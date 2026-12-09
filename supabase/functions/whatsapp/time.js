// Utilitários de data/hora com fuso horário (sem dependências externas).
// Tudo é guardado em UTC (ISO) e convertido para o fuso local só para exibir/calcular "dia".
import { config } from './config.js';

const fmtCache = new Map();
function dtf(tz) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    fmtCache.set(tz, f);
  }
  return f;
}

/** Partes da data no fuso local: {y, m, d, h, mi, s} */
export function localParts(date, tz = config.tz) {
  const o = {};
  for (const p of dtf(tz).formatToParts(date)) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return { y: o.year, m: o.month, d: o.day, h: o.hour, mi: o.minute, s: o.second };
}

function offsetMs(date, tz) {
  const p = localParts(date, tz);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Converte "relógio local" (y-m-d h:mi no fuso) em Date UTC. */
export function zonedToUtc(y, m, d, h = 0, mi = 0, tz = config.tz) {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const off1 = offsetMs(new Date(guess), tz);
  let t = guess - off1;
  const off2 = offsetMs(new Date(t), tz);
  if (off2 !== off1) t = guess - off2;
  return new Date(t);
}

/** Offset do fuso como "+hh:mm"/"-hh:mm" (ex.: -04:00) */
export function offsetString(date = new Date(), tz = config.tz) {
  const min = Math.round(offsetMs(date, tz) / 60000);
  const sign = min < 0 ? '-' : '+';
  const a = Math.abs(min);
  return `${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}

/** Início do dia local (00:00) deslocado em N dias. */
export function startOfLocalDay(date, addDays = 0, tz = config.tz) {
  const p = localParts(date, tz);
  const n = new Date(Date.UTC(p.y, p.m - 1, p.d + addDays));
  return zonedToUtc(n.getUTCFullYear(), n.getUTCMonth() + 1, n.getUTCDate(), 0, 0, tz);
}

/** Define horário "HH:MM" (local) no mesmo dia local de `date`. */
export function atLocalTime(date, hhmm, tz = config.tz) {
  const [h, mi] = hhmm.split(':').map(Number);
  const p = localParts(date, tz);
  return zonedToUtc(p.y, p.m, p.d, h, mi, tz);
}

/** Soma N dias de calendário local mantendo o horário local. */
export function addLocalDays(date, n, tz = config.tz) {
  const p = localParts(date, tz);
  const x = new Date(Date.UTC(p.y, p.m - 1, p.d + n));
  return zonedToUtc(x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate(), p.h, p.mi, tz);
}

/** Diferença em dias de calendário local (b - a). */
export function diffLocalDays(a, b, tz = config.tz) {
  const pa = localParts(a, tz), pb = localParts(b, tz);
  return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / 86400000);
}

export const isSameLocalDay = (a, b) => diffLocalDays(a, b) === 0;
export const localDateKey = (date) => {
  const p = localParts(date);
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
};
export const localMinutes = (date) => {
  const p = localParts(date);
  return p.h * 60 + p.mi;
};
export const hhmmToMinutes = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
export const isSunday = (date) => {
  const p = localParts(date);
  return new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay() === 0;
};
export const isLastDayOfMonth = (date) => {
  const p = localParts(date);
  return new Date(Date.UTC(p.y, p.m - 1, p.d + 1)).getUTCDate() === 1;
};

/** Intervalo [início, fim) do mês local de `date`, deslocado em `monthOffset` meses. */
export function monthRange(date, monthOffset = 0) {
  const p = localParts(date);
  const first = new Date(Date.UTC(p.y, p.m - 1 + monthOffset, 1));
  const next = new Date(Date.UTC(p.y, p.m - 1 + monthOffset + 1, 1));
  return {
    start: zonedToUtc(first.getUTCFullYear(), first.getUTCMonth() + 1, 1),
    end: zonedToUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, 1),
    label: `${String(first.getUTCMonth() + 1).padStart(2, '0')}/${first.getUTCFullYear()}`,
  };
}

/** "YYYY-MM" -> intervalo do mês */
export function monthRangeFromRef(ref) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ref || ''));
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  const end = new Date(Date.UTC(y, mo, 1));
  return {
    start: zonedToUtc(y, mo, 1),
    end: zonedToUtc(end.getUTCFullYear(), end.getUTCMonth() + 1, 1),
    label: `${String(mo).padStart(2, '0')}/${y}`,
  };
}

// ---------- Formatação para exibir ----------
const pad = (n) => String(n).padStart(2, '0');
export const fmtDate = (date) => { const p = localParts(date); return `${pad(p.d)}/${pad(p.m)}/${p.y}`; };
export const fmtDayMonth = (date) => { const p = localParts(date); return `${pad(p.d)}/${pad(p.m)}`; };
export const fmtTime = (date) => { const p = localParts(date); return `${pad(p.h)}:${pad(p.mi)}`; };
export const fmtDateTime = (date) => `${fmtDate(date)} ${fmtTime(date)}`;

const wdFmt = (tz, style) => new Intl.DateTimeFormat('pt-BR', { timeZone: tz, weekday: style });
export const weekdayName = (date, style = 'long') => wdFmt(config.tz, style).format(date);
export const weekdayShort = (date) => weekdayName(date, 'short').replace('.', '');

/** "hoje", "amanhã", "sex 11/12"... */
export function fmtDayLabel(date, now = new Date()) {
  const diff = diffLocalDays(now, date);
  if (diff === 0) return 'hoje';
  if (diff === 1) return 'amanhã';
  return `${weekdayShort(date)} ${fmtDayMonth(date)}`;
}

// ---------- Interpretação de datas vindas do modelo ----------
/** Aceita ISO com offset/Z (usa direto) ou ISO "ingênuo" (assume o fuso local). */
export function parseModelDate(str) {
  if (!str || typeof str !== 'string') return null;
  const s = str.trim();
  if (!s) return null;
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s) && s.includes('T')) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
  if (!m) return null;
  return zonedToUtc(+m[1], +m[2], +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0);
}

/** Tabela dos próximos dias (ajuda o modelo a não errar "sexta", "dia 15"...). */
export function calendarTable(now, days = 21) {
  const lines = [];
  for (let i = 0; i < days; i++) {
    const d = addLocalDays(now, i);
    const tag = i === 0 ? ' (HOJE)' : i === 1 ? ' (AMANHÃ)' : '';
    lines.push(`- ${localDateKey(d)} = ${weekdayName(d)}${tag}`);
  }
  return lines.join('\n');
}

// ---------- Fallback: horário citado no texto (quando o modelo não devolve due_date) ----------
const NUM = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, 'três': 3, quatro: 4, cinco: 5, dez: 10, quinze: 15, vinte: 20, trinta: 30, meia: 0.5 };
const toNum = (s) => (/^\d+([.,]\d+)?$/.test(s) ? Number(s.replace(',', '.')) : NUM[s.toLowerCase()]);

/** Extrai data/hora de frases como "em 5 minutos", "daqui a 2 horas", "às 18:20", "amanhã às 9h". */
export function parseTimeFromText(text, now) {
  const t = String(text || '').toLowerCase();
  const rel = /(?:\bem\b|daqui\s*(?:a|há)?|dentro de)\s*(\d+(?:[.,]\d+)?|uma?|dois|duas|tr[eê]s|quatro|cinco|dez|quinze|vinte|trinta|meia)\s*(min(?:uto)?s?|h(?:ora)?s?)\b/.exec(t);
  if (rel) {
    const n = toNum(rel[1]);
    if (n) {
      const ms = rel[2].startsWith('h') ? n * 3600_000 : n * 60_000;
      return new Date(now.getTime() + ms);
    }
  }
  const abs = /(?:\b[àa]s?\b|para\s+as|pras|para\s+[àa]s)\s*(\d{1,2})(?:\s*[:h]\s*(\d{2}))?\s*(?:h|horas?)?\b/.exec(t)
    || /\b(\d{1,2})\s*[:h]\s*(\d{2})\b/.exec(t) || /\b(\d{1,2})\s*h\b/.exec(t);
  if (abs) {
    const h = Number(abs[1]), mi = Number(abs[2] || 0);
    if (h > 23 || mi > 59) return null;
    let base = now;
    if (/depois de amanh[ãa]/.test(t)) base = addLocalDays(now, 2);
    else if (/amanh[ãa]/.test(t)) base = addLocalDays(now, 1);
    let d = atLocalTime(base, `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`);
    if (d.getTime() <= now.getTime() && base === now) d = addLocalDays(d, 1);
    return d;
  }
  return null;
}
