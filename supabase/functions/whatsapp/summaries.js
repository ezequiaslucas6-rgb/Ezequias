// Montagem das mensagens de listagem e resumos (matinal, semanal, mensal, sob demanda).
import { config } from './config.js';
import { amountLabel, brl, hasAmount, highValueTag, isHighValue } from './format.js';
import {
  addLocalDays, fmtDate, fmtDayLabel, fmtDayMonth, fmtTime, startOfLocalDay, weekdayName,
} from './time.js';

const parse = (s) => new Date(s);

// ---------- linhas ----------
export const taskLine = (t) => `• *T${t.id}* ${t.title}${t.notes ? `\n   _${t.notes}_` : ''}`;

export const reminderLine = (r, now) =>
  `• *L${r.id}* ${fmtDayLabel(parse(r.remind_at), now)} ${fmtTime(parse(r.remind_at))} — ${r.title}${r.notes ? `\n   _${r.notes}_` : ''}`;

export function boletoLine(b, now) {
  const due = parse(b.due_at);
  const code = b.code_id ?? b.any_id;
  let s = `• *B${code}* ${fmtDayLabel(due, now)} — ${b.description} — ${amountLabel(b.amount)}`;
  if (isHighValue(b.amount)) s += `\n   ${highValueTag(b.amount)}`;
  return s;
}

function totalsBlock(boletos) {
  const withValue = boletos.filter((b) => hasAmount(b.amount));
  const missing = boletos.length - withValue.length;
  const total = withValue.reduce((acc, b) => acc + b.amount, 0);
  return { total, missing };
}

function highValueCounter(boletos) {
  if (!(config.highValueThreshold > 0)) return '';
  const n = boletos.filter((b) => isHighValue(b.amount)).length;
  if (!n) return '';
  return `⚠️ *${n} boleto${n > 1 ? 's' : ''} acima de ${brl(config.highValueThreshold)} neste período!*`;
}

const section = (title, lines) => (lines.length ? `${title}\n${lines.join('\n')}` : '');

async function overdueSection(db, user, now) {
  const overdue = await db.pendingBoletos(user, null, startOfLocalDay(now));
  if (!overdue.length) return '';
  return section('⛔ *Boletos vencidos e não pagos*', overdue.map((b) => boletoLine({ ...b }, now)));
}

// ---------- RESUMO DO DIA ----------
export async function buildDaySummary(db, user, now, { morning = false } = {}) {
  const t0 = startOfLocalDay(now);
  const t1 = startOfLocalDay(now, 1);
  const tasks = await db.pendingTasks(user);
  const plain = await db.pendingReminders(user, t0, t1);
  const boletos = await db.pendingBoletos(user, t0, t1);

  const head = morning
    ? `☀️ *Bom dia! Resumo de ${weekdayName(now)}, ${fmtDate(now)}*`
    : `📅 *Hoje — ${weekdayName(now)}, ${fmtDate(now)}*`;

  const blocks = [
    section('🗓️ *Lembretes de hoje*', plain.map((r) => reminderLine(r, now))),
    section('💳 *Boletos que vencem hoje*', boletos.map((b) => boletoLine(b, now))),
    highValueCounter(boletos),
    await overdueSection(db, user, now),
    section('📝 *Tarefas pendentes*', tasks.map(taskLine)),
  ].filter(Boolean);

  if (!blocks.length) blocks.push('Nada pendente para hoje. 🎉');
  return [head, ...blocks].join('\n\n');
}

// ---------- RESUMO SEMANAL ----------
export async function buildWeekSummary(db, user, now) {
  const t0 = startOfLocalDay(now);
  const t7 = startOfLocalDay(now, 7);
  const boletos = await db.pendingBoletos(user, t0, t7);
  const plain = await db.pendingReminders(user, t0, t7);
  const tasks = await db.pendingTasks(user);

  const head = `📆 *Resumo da semana (${fmtDayMonth(t0)} a ${fmtDayMonth(addLocalDays(t0, 6))})*`;

  const blocks = [];
  if (boletos.length) {
    const { total, missing } = totalsBlock(boletos);
    const lines = boletos.map((b) => boletoLine(b, now));
    const foot = [`*Total estimado da semana: ${brl(total)}*`];
    if (missing) foot.push(`_${missing} boleto${missing > 1 ? 's' : ''} sem valor cadastrado — total pode estar maior._`);
    const counter = highValueCounter(boletos);
    blocks.push(['💳 *Boletos da semana*', ...(counter ? [counter] : []), ...lines, '', ...foot].join('\n'));
  } else {
    blocks.push('💳 *Boletos da semana*\nNenhum boleto a vencer nos próximos 7 dias.');
  }

  blocks.push(
    plain.length
      ? section('🗓️ *Lembretes e compromissos da semana*', plain.map((r) => reminderLine(r, now)))
      : '🗓️ *Lembretes e compromissos da semana*\nNada agendado.',
  );

  const overdue = await overdueSection(db, user, now);
  if (overdue) blocks.push(overdue);
  if (tasks.length) blocks.push(section(`📝 *Tarefas sem data (${tasks.length})*`, tasks.map(taskLine)));

  return [head, ...blocks].join('\n\n');
}

// ---------- BOLETOS PAGOS NO MÊS ----------
export async function buildMonthlyPaid(db, user, range) {
  const paid = await db.paidBoletos(user, range.start, range.end);
  const head = `✅ *Boletos pagos — ${range.label}*`;
  if (!paid.length) return `${head}\nNenhum boleto concluído/pago neste mês.`;

  const lines = paid.map((b) => {
    const done = fmtDayMonth(parse(b.completed_at));
    const due = b.due_at ? ` (venc. ${fmtDayMonth(parse(b.due_at))})` : '';
    return `• ${done}${due} — ${b.description} — ${amountLabel(b.amount)}`;
  });
  const { total, missing } = totalsBlock(paid);
  const foot = [`*Total pago no mês: ${brl(total)}*  (${paid.length} boleto${paid.length > 1 ? 's' : ''})`];
  if (missing) foot.push(`_${missing} boleto${missing > 1 ? 's' : ''} pago${missing > 1 ? 's' : ''} sem valor cadastrado — total pode estar maior._`);
  return [head, ...lines, '', ...foot].join('\n');
}

// ---------- LISTA COMPLETA (sob demanda) ----------
export async function buildAllPending(db, user, now) {
  const t0 = startOfLocalDay(now);
  const tasks = await db.pendingTasks(user);
  const plain = await db.pendingReminders(user, t0, null);
  const boletos = await db.pendingBoletos(user, t0, null);

  const blocks = [
    section('📝 *Tarefas*', tasks.map(taskLine)),
    section('🗓️ *Lembretes*', plain.map((r) => reminderLine(r, now))),
    section('💳 *Boletos a pagar*', boletos.map((b) => boletoLine(b, now))),
    highValueCounter(boletos),
    await overdueSection(db, user, now),
  ].filter(Boolean);

  if (!blocks.length) return 'Você não tem nada pendente. 🎉';
  return ['📋 *Suas pendências*', ...blocks, '_Para concluir: "concluir T3", "paguei a conta de luz"._'].join('\n\n');
}
