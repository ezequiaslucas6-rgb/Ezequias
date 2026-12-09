// Regras de negócio: transforma o JSON do Gemini em registros no SQLite e monta as respostas.
import crypto from 'node:crypto';
import { config } from './config.js';
import { amountLabel, brl, clean, hasAmount, highValueTag, normalize } from './format.js';
import {
  buildAllPending, buildDaySummary, buildMonthlyPaid, buildWeekSummary,
} from './summaries.js';
import {
  addLocalDays, atLocalTime, diffLocalDays, fmtDate, fmtDateTime, fmtDayLabel, fmtTime,
  localDateKey, localMinutes, monthRange, monthRangeFromRef, parseModelDate, parseTimeFromText, weekdayShort,
} from './time.js';

const STOPWORDS = new Set((
  'de da do das dos a o as os e em um uma pra para por pagar paguei pago pagamos concluir concluido concluida ' +
  'feito feita finalizar finalizei tarefa tarefas lembrete boleto conta ja eu minha meu que foi ok'
).split(' '));

const round2 = (n) => Math.round(n * 100) / 100;

/** Valor em reais citado no texto: "25 reais", "R$ 12,50", "1.234,56 conto". */
export function parseAmountFromText(text) {
  const t = String(text || '').toLowerCase();
  const m = /r\$\s*(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/.exec(t)
    || /(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:reais|real|conto|contos|pila|pilas|r\$)\b/.exec(t);
  if (!m) return null;
  let n = m[1];
  if (/,\d{1,2}$/.test(n)) n = n.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(n)) n = n.replace(/\./g, '');
  const v = Number(n);
  return Number.isFinite(v) && v > 0 ? v : null;
}

/** Título curto e limpo (o modelo "lite" às vezes cola explicações ou os exemplos do Guia). */
function shortTitle(t, max = 60) {
  let s = clean(t, 200).split(/\s+-\s+|\s*\(|\s*:\s/)[0].trim();
  return s.length > max ? s.slice(0, max).replace(/\s+\S*$/, '') : s;
}

export function createHandlers({ db, ai, user, finance = null, historyStore = null, clock = () => new Date() }) {
  // ------------------------------------------------------------------ criação
  async function createTask(a) {
    if (parseTimeFromText(currentText, clock())) return createReminder(a);
    const title = shortTitle(a.title, 80);
    if (!title) return null;
    const id = await db.addTask({ user, title, notes: clean(a.notes, 500) || null, now: clock() });
    return `✅ Tarefa *T${id}* criada: ${title}`;
  }

  let currentText = '';

  async function createReminder(a) {
    const title = shortTitle(a.title, 80);
    if (!title) return null;
    const now = clock();
    const due = parseModelDate(a.due_date) || parseTimeFromText(currentText, now);
    if (!due) {
      const id = await db.addTask({ user, title, notes: clean(a.notes, 500) || null, now });
      return `✅ Não identifiquei data/hora, então salvei como tarefa *T${id}*: ${title}\nSe quiser lembrete, me diga quando.`;
    }
    if (due.getTime() < now.getTime() - 60_000) {
      return `⚠️ Esse horário (${fmtDateTime(due)}) já passou, então *não* criei o lembrete "${title}". Me diga um novo horário.`;
    }
    const id = await db.addReminder({
      user, kind: 'LEMBRETE', title, notes: clean(a.notes, 500) || null,
      remind_at: due, due_at: null, now,
    });
    return `⏰ Lembrete *L${id}* criado: ${title}\n🗓️ ${fmtDayLabel(due, now)} (${weekdayShort(due)} ${fmtDate(due)}) às ${fmtTime(due)}`;
  }

  function advanceTitle(model, description, days) {
    const label = `${days} dia${days > 1 ? 's' : ''}`;
    const m = /(\d+)\s*dias?/i.exec(model || '');
    if (model && m && Number(m[1]) === days) return clean(model, 200);
    return `Aviso prévio: Vencimento em ${label} - ${description}`;
  }

  async function createBoleto(a) {
    const now = clock();
    const description = clean(a.title) || 'Boleto';
    const amount = hasAmount(a.amount) && a.amount >= 0 ? round2(a.amount) : null;
    let due = parseModelDate(a.due_date);

    if (!due) {
      const notes = [amount != null ? `Valor: ${brl(amount)}` : null, clean(a.notes, 500) || null].filter(Boolean).join(' | ');
      const id = await db.addTask({ user, title: `Pagar: ${description}`, notes: notes || null, now });
      return `💳 Não consegui identificar o *vencimento*, então salvei como tarefa *T${id}*: Pagar ${description}${amount != null ? ` (${brl(amount)})` : ''}.\nMe diga a data de vencimento para eu agendar os avisos.`;
    }
    if (localMinutes(due) === 0) due = atLocalTime(due, config.dueReminderTime);

    if (await db.findDuplicateBoleto({ user, due_at: due, amount, description })) {
      return `ℹ️ Esse boleto (${description}, venc. ${fmtDate(due)}) já está cadastrado — não dupliquei.`;
    }

    // ---- aviso prévio
    let adv = parseModelDate(a.advance_due_date);
    if (adv && localMinutes(adv) === 0) adv = atLocalTime(adv, config.advanceReminderTime);
    if (!adv || adv.getTime() >= due.getTime()) {
      const days = (due.getTime() - now.getTime()) < 48 * 3600_000 ? 1 : config.advanceDays;
      adv = atLocalTime(addLocalDays(due, -days), config.advanceReminderTime);
    }
    const advDays = Math.max(1, diffLocalDays(adv, due));
    const advanceStillValid = adv.getTime() > now.getTime() + 30_000;

    const overdue = due.getTime() <= now.getTime();
    const groupKey = crypto.randomUUID();
    const notes = [
      amount != null && !/R\$/.test(a.notes || '') ? `Valor: ${brl(amount)}` : null,
      clean(a.notes, 600) || null,
    ].filter(Boolean).join('\n');

    const category = clean(a.category, 60) || null;
    const common = { user, group_key: groupKey, description, amount, notes: notes || null, due_at: due, now, category };
    const rows = [];
    if (advanceStillValid) {
      rows.push({ ...common, kind: 'BOLETO_AVISO', title: advanceTitle(a.advance_title, description, advDays), remind_at: adv });
    }
    rows.push({
      ...common, kind: 'BOLETO_VENCIMENTO', title: description,
      remind_at: overdue ? new Date(now.getTime() + 60_000) : due,
    });
    const ids = await db.addBoletoGroup(rows);
    const code = ids[ids.length - 1]; // id do registro de vencimento

    const lines = [
      `💳 *Boleto cadastrado* (*B${code}*)`,
      `${description} — ${amountLabel(amount)}`,
      `Vencimento: ${weekdayShort(due)} ${fmtDate(due)}${overdue ? ' _(já venceu!)_' : ''}`,
    ];
    const hv = highValueTag(amount);
    if (hv) lines.push(hv);
    lines.push('', '*Avisos agendados:*');
    if (advanceStillValid) lines.push(`1️⃣ Aviso prévio: ${fmtDate(adv)} às ${fmtTime(adv)} (${advDays} dia${advDays > 1 ? 's' : ''} antes)`);
    else lines.push('• O horário do aviso prévio já passou — agendei só o lembrete do vencimento.');
    lines.push(`${advanceStillValid ? '2️⃣' : '•'} Vencimento: ${overdue ? 'em instantes' : `${fmtDate(due)} às ${fmtTime(due)}`}`);
    if (amount == null) lines.push('', '⚠️ Valor não identificado. O total dos resumos ficará incompleto.');
    return lines.join('\n');
  }

  // ------------------------------------------------------------------ conclusão
  function significantTokens(ref) {
    const all = normalize(ref).split(' ').filter(Boolean);
    const sig = all.filter((t) => !STOPWORDS.has(t));
    return sig.length ? sig : all;
  }
  const score = (tokens, text) => (tokens.length ? tokens.filter((t) => text.includes(t)).length / tokens.length : 0);

  async function candidatesFor(ref) {
    const tokens = significantTokens(ref);
    if (!tokens.length) return [];
    const list = [];
    for (const t of await db.pendingTasks(user)) {
      list.push({ type: 'task', item: t, label: `*T${t.id}* ${t.title}`, s: score(tokens, normalize(`${t.title} ${t.notes || ''}`)) });
    }
    for (const b of await db.pendingBoletos(user)) {
      list.push({ type: 'boleto', item: b, label: `*B${b.code_id ?? b.any_id}* ${b.description} — ${amountLabel(b.amount)}`, s: score(tokens, normalize(b.description)) });
    }
    for (const r of await db.pendingReminders(user)) {
      list.push({ type: 'reminder', item: r, label: `*L${r.id}* ${r.title}`, s: score(tokens, normalize(r.title)) });
    }
    const best = Math.max(0, ...list.map((c) => c.s));
    if (best < 0.6) return [];
    return list.filter((c) => c.s === best);
  }

  async function completeResolved(c) {
    const now = clock();
    if (c.type === 'task') {
      await db.completeTask({ user, id: c.item.id, now });
      return `✅ Tarefa *T${c.item.id}* concluída: ${c.item.title}`;
    }
    if (c.type === 'reminder') {
      await db.completeReminder({ user, id: c.item.id, now });
      return `✅ Lembrete *L${c.item.id}* concluído: ${c.item.title}`;
    }
    const n = await db.completeBoletoGroup({ user, group_key: c.item.group_key, now });
    let msg = `✅ *Boleto pago*: ${c.item.description} — ${amountLabel(c.item.amount)}\n_${n > 1 ? 'Aviso prévio e vencimento encerrados' : 'Lembrete encerrado'} (contado uma única vez no resumo mensal)._`;
    if (finance?.enabled) {
      if (hasAmount(c.item.amount)) {
        const r = await finance.lancar({
          data: localDateKey(now), desc: c.item.description, cat: c.item.category || '', sub: 'Boleto', valor: c.item.amount,
        }, `boleto:${c.item.group_key}`);
        msg += '\n' + financeLine(r);
      } else {
        msg += '\n_Sem valor cadastrado: não lancei no app de finanças. Diga "gastei X com ' + c.item.description + '" para lançar._';
      }
    }
    return msg;
  }

  async function completeByReference(refRaw) {
    const ref = clean(refRaw, 200);
    if (!ref) return 'Qual tarefa/boleto você quer concluir? Ex.: "concluir T3" ou "paguei a conta de luz".';

    const m = /^\s*([tlb])?\s*#?(\d+)\s*$/i.exec(ref);
    if (m) {
      const prefix = m[1]?.toUpperCase();
      const id = Number(m[2]);
      if (!prefix || prefix === 'T') {
        const t = await db.getTask(user, id);
        if (t) return t.status === 'done' ? `ℹ️ A tarefa *T${id}* já estava concluída.` : completeResolved({ type: 'task', item: t });
      }
      if (!prefix || prefix === 'L' || prefix === 'B') {
        const r = await db.getReminder(user, id);
        if (r) {
          if (r.kind === 'LEMBRETE') {
            return r.status === 'done' ? `ℹ️ O lembrete *L${id}* já estava concluído.` : completeResolved({ type: 'reminder', item: r });
          }
          const g = await db.boletoByGroup(user, r.group_key);
          return g.status === 'done'
            ? `ℹ️ Esse boleto já estava marcado como pago.`
            : completeResolved({ type: 'boleto', item: g });
        }
      }
      return `Não encontrei nenhum item *${ref.toUpperCase()}*. Diga "lista minhas tarefas" para ver os códigos.`;
    }

    const found = await candidatesFor(ref);
    if (found.length === 1) return completeResolved(found[0]);
    if (found.length > 1) {
      return `Encontrei mais de um item parecido com "${ref}". Qual deles?\n${found.map((c) => `• ${c.label}`).join('\n')}\n\nResponda, por exemplo: "concluir ${found[0].label.match(/\*([TLB]\d+)\*/)[1]}".`;
    }
    return `Não encontrei nada pendente parecido com "${ref}". Diga "lista minhas tarefas" para ver os códigos.`;
  }

  // ------------------------------------------------------------------ finanças
  function financeLine(r) {
    if (r.ok) return `💸 Lançado no app de finanças: ${r.cat}${r.tipo ? ` · ${r.tipo}` : ''}${r.duplicado ? ' _(já estava lançado)_' : ''}`;
    if (r.queued) return '⚠️ Não consegui falar com o app de finanças agora; vou lançar sozinho assim que a conexão voltar.';
    return '';
  }

  async function registerExpense(a) {
    if (!finance?.enabled) return '💸 O app Minhas Finanças ainda não está conectado (falta FINANCE_PIN no .env).';
    const desc = shortTitle(a.title, 50) || 'Gasto';
    const textAmount = parseAmountFromText(currentText);
    const valor = hasAmount(a.amount) && a.amount > 0 ? round2(a.amount) : textAmount ? round2(textAmount) : null;
    if (valor == null) return `Qual foi o valor de "${desc}"? Ex.: "gastei 45 no mercado".`;
    const now = clock();
    const d = parseModelDate(a.expense_date);
    const data = d && d.getTime() <= now.getTime() + 86400_000 ? localDateKey(d) : localDateKey(now);
    const r = await finance.lancar({
      data, desc, cat: clean(a.category, 60) || '', sub: clean(a.subcategory, 60) || '', valor,
    }, `gasto:${crypto.randomUUID()}`);
    if (r.ok) return `💸 *Gasto lançado*: ${desc} — ${brl(valor)}\n${r.cat}${r.tipo ? ` · ${r.tipo}` : ''} · ${fmtDate(parseModelDate(data))}`;
    return `💸 Gasto anotado: ${desc} — ${brl(valor)}\n${financeLine(r)}`;
  }

  async function consultFinance(a) {
    if (!finance?.enabled) return '💸 O app Minhas Finanças ainda não está conectado (falta FINANCE_PIN no .env).';
    const now = clock();
    const range = monthRangeFromRef(a.month_ref) ?? monthRange(now);
    const mes = `${range.label.slice(3)}-${range.label.slice(0, 2)}`;
    let r;
    try { r = await finance.resumo(mes); } catch (err) {
      return `⚠️ Não consegui ler o app de finanças agora (${err.message}).`;
    }
    const lines = [`💰 *Finanças — ${range.label}*`];
    if (r.renda > 0) {
      lines.push(`Renda: ${brl(r.renda)}`, `Gasto: ${brl(r.total)} (${Math.round((r.total / r.renda) * 100)}%)`, `*Sobra: ${brl(r.renda - r.total)}*`);
    } else {
      lines.push(`Gasto: ${brl(r.total)}`);
    }
    const tipos = Object.entries(r.porTipo || {}).sort((x, y) => y[1] - x[1]);
    if (tipos.length) {
      lines.push('', '*Por tipo*');
      for (const [t, v] of tipos) {
        const pct = r.renda > 0 ? Math.round((v / r.renda) * 100) : null;
        const meta = r.metas?.[t] ? Math.round(r.metas[t] * 100) : null;
        const flag = pct != null && meta != null && pct > meta ? ' ⚠️' : '';
        lines.push(`• ${t}: ${brl(v)}${pct != null ? ` (${pct}%${meta != null ? ` · meta ${meta}%` : ''})` : ''}${flag}`);
      }
      if (r.cartao > 0) lines.push(`_Inclui ${brl(r.cartao)} de parcelas de cartão no mês._`);
    }
    const cats = Object.entries(r.porCat || {}).sort((x, y) => y[1] - x[1]).slice(0, 6);
    if (cats.length) {
      lines.push('', '*Maiores categorias*');
      for (const [c, v] of cats) lines.push(`• ${c}: ${brl(v)}`);
    }
    // boletos ainda em aberto no mês (do próprio assistente)
    const open = await db.pendingBoletos(user, range.start, range.end);
    if (open.length) {
      const tot = open.filter((b) => hasAmount(b.amount)).reduce((x, b) => x + b.amount, 0);
      lines.push('', `📌 Boletos ainda a pagar no mês: ${open.length} (${brl(tot)})`);
      if (r.renda > 0) lines.push(`Sobra estimada após pagar: *${brl(r.renda - r.total - tot)}*`);
    }
    if (!r.qtd) lines.push('', '_Nenhum lançamento neste mês ainda._');
    return lines.join('\n');
  }

  // ------------------------------------------------------------------ listas
  async function list(scope) {
    const now = clock();
    if (scope === 'HOJE') return await buildDaySummary(db, user, now);
    if (scope === 'SEMANA') return await buildWeekSummary(db, user, now);
    return await buildAllPending(db, user, now);
  }

  async function monthlyPaid(monthRef) {
    const now = clock();
    const range = monthRangeFromRef(monthRef) ?? monthRange(now);
    return await buildMonthlyPaid(db, user, range);
  }

  // ------------------------------------------------------------------ despacho
  async function runAction(a) {
    switch (a.intent) {
      case 'CRIAR_TAREFA': return a.due_date ? createReminder(a) : createTask(a);
      case 'CRIAR_LEMBRETE': return createReminder(a);
      case 'CRIAR_BOLETO': return createBoleto(a);
      case 'LISTAR_PENDENCIAS': return list(a.list_scope || 'TODAS');
      case 'CONCLUIR_TAREFA': return completeByReference(a.task_reference || a.title);
      case 'REGISTRAR_GASTO': return registerExpense(a);
      case 'CONSULTAR_FINANCAS': return consultFinance(a);
      case 'RESUMO_MENSAL_PAGOS': return monthlyPaid(a.month_ref);
      default: return null; // CONVERSA_GERAL -> usa reply_message
    }
  }

  /**
   * @param {{text?: string, media?: object, timestamp?: number}} msg  timestamp em segundos (do WhatsApp)
   * @returns {Promise<string>} texto a enviar de volta
   */
  // Memória curta da conversa (últimas trocas, até 20 min) para entender respostas como "25 reais".
  let history = [];
  const HISTORY_MS = 20 * 60_000;

  async function handleMessage({ text, media, timestamp }) {
    const real = clock();
    if (historyStore) history = (await historyStore.load()) || [];
    history = history.filter((h) => real.getTime() - h.at < HISTORY_MS).slice(-8);
    const msgTime = timestamp && timestamp * 1000 <= real.getTime() ? new Date(timestamp * 1000) : real;
    currentText = text || '';
    const fin = finance?.enabled ? await finance.refresh() : null;
    const result = await ai.interpret({ text, media, now: msgTime, finance: fin, history });

    const outputs = [];
    let hasChat = false;
    for (const action of result.actions) {
      if (action.intent === 'CONVERSA_GERAL') { hasChat = true; continue; }
      try {
        const out = await runAction(action);
        if (out) outputs.push(out);
      } catch (err) {
        console.error('Erro ao executar ação', action.intent, err);
        outputs.push(`⚠️ Falha ao executar "${action.intent}": ${err.message}`);
      }
    }
    if ((hasChat || !outputs.length) && result.reply_message) outputs.push(result.reply_message);
    const reply = outputs.length ? outputs.join('\n\n') : 'Não entendi 😅 Pode reformular?';
    const userText = media ? `[${media.kind}] ${text || ''}`.trim() : text || '';
    history.push({ role: 'user', text: userText, at: real.getTime() }, { role: 'model', text: reply.slice(0, 600), at: real.getTime() });
    if (historyStore) await historyStore.save(history.slice(-8));
    return reply;
  }

  return { handleMessage, completeByReference, runAction };
}
