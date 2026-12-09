// Serviço de Cron: dispara lembretes/avisos vencidos e as rotinas (matinal, semanal, mensal).
// Um único node-cron roda a cada minuto; as rotinas têm "catch-up": se o Termux estava fechado
// no horário exato, o resumo é enviado assim que o app voltar (dentro da janela do dia).
import { config } from './config.js';
import { amountLabel, clean, highValueTag } from './format.js';
import { buildDaySummary, buildMonthlyPaid, buildWeekSummary } from './summaries.js';
import {
  diffLocalDays, fmtDayLabel, fmtTime, hhmmToMinutes, isLastDayOfMonth, isSunday, localDateKey,
  localMinutes, monthRange, weekdayShort, fmtDayMonth,
} from './time.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const parse = (s) => new Date(s);

function noValueLine(notes) {
  return clean(String(notes || '').split('\n').filter((l) => !/^\s*valor\s*:/i.test(l)).join(' · '), 400);
}

export function formatReminderMessage(r, now) {
  const when = parse(r.remind_at);
  const lateMin = Math.round((now.getTime() - when.getTime()) / 60000);
  const lateNote = lateMin >= 10 ? `\n_(estava agendado para ${fmtDayLabel(when, now)} ${fmtTime(when)})_` : '';

  if (r.kind === 'LEMBRETE') {
    const extra = r.notes ? `\n📝 ${clean(r.notes, 400)}` : '';
    return `⏰ *Lembrete:* ${r.title}${extra}${lateNote}`;
  }

  // Boletos
  const due = parse(r.due_at);
  const dayDiff = diffLocalDays(now, due); // >0 futuro, 0 hoje, <0 vencido
  const lines = [];
  if (r.kind === 'BOLETO_AVISO') {
    lines.push(`🔔 *${r.title}*`);
  } else if (dayDiff < 0) {
    lines.push(`⛔ *BOLETO VENCIDO:* ${r.title}`);
  } else {
    lines.push(`💳 *VENCE HOJE:* ${r.title}`);
  }
  lines.push(`💰 Valor: ${amountLabel(r.amount)}`);
  lines.push(`📅 Vencimento: ${weekdayShort(due)} ${fmtDayMonth(due)}`);
  const hv = highValueTag(r.amount);
  if (hv) lines.push(hv);
  const n = noValueLine(r.notes);
  if (n) lines.push(`📝 ${n}`);
  lines.push(`_Pagou? Responda "paguei ${clean(r.description || r.title, 40)}" ou "concluir B${r.id}"._`);
  return lines.join('\n') + lateNote;
}

export function createScheduler({ db, user, wa, finance = null, clock = () => new Date(), log = console }) {
  let running = false;

  async function sendDueReminders(now) {
    const due = await db.dueReminders(now);
    if (!due.length) return;

    // Se aviso prévio e vencimento do mesmo boleto venceram juntos (ex.: app ficou fechado),
    // envia só o do vencimento.
    const hasVenc = new Set(due.filter((r) => r.kind === 'BOLETO_VENCIMENTO').map((r) => r.group_key));
    for (const r of due) {
      if (r.kind === 'BOLETO_AVISO' && hasVenc.has(r.group_key)) {
        await db.markNotified(r.id, now);
        continue;
      }
      try {
        await wa.sendToUser(formatReminderMessage(r, now));
        await db.markNotified(r.id, clock());
      } catch (err) {
        log.error(`Falha ao enviar lembrete ${r.id}; tentarei de novo no próximo minuto:`, err?.message || err);
        return; // provavelmente sem conexão; não insiste nos demais
      }
      await sleep(1200);
    }
  }

  async function runRoutine(job, key, build) {
    if (await db.jobRan(job, key)) return;
    await wa.sendToUser(await build());
    await db.logJob(job, key);
  }

  async function runRoutines(now) {
    const mins = localMinutes(now);
    const key = localDateKey(now);

    const m0 = hhmmToMinutes(config.morningTime);
    if (mins >= m0 && mins < m0 + 240) {
      await runRoutine('morning', key, () => buildDaySummary(db, user, now, { morning: true }));
    }
    if (isSunday(now) && mins >= hhmmToMinutes(config.weeklyTime)) {
      await runRoutine('weekly', key, () => buildWeekSummary(db, user, now));
    }
    if (isLastDayOfMonth(now) && mins >= hhmmToMinutes(config.monthlyTime)) {
      await runRoutine('monthly', key, () => buildMonthlyPaid(db, user, monthRange(now)));
    }
    if (mins === 180) await db.pruneProcessed(new Date(now.getTime() - 30 * 86400_000));
  }

  async function tick() {
    if (running) return;
    if (!wa.isConnected()) return;
    running = true;
    try {
      const now = clock();
      await sendDueReminders(now);
      await runRoutines(now);
      if (finance?.enabled) await finance.tick();
    } catch (err) {
      log.error('Erro no tick do agendador:', err?.message || err);
    } finally {
      running = false;
    }
  }

  let task = null;
  async function start() {
    // a cada minuto, no fuso configurado (node-cron só é carregado no Termux)
    const cron = (await import('node-cron')).default;
    task = cron.schedule('* * * * *', tick, { timezone: config.tz });
    log.log(`⏱️  Agendador ativo (fuso ${config.tz}): lembretes a cada minuto | matinal ${config.morningTime} | domingo ${config.weeklyTime} | fim do mês ${config.monthlyTime}`);
    return task;
  }
  function stop() { task?.stop(); }

  return { start, stop, tick };
}
