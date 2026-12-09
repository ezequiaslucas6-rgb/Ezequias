// Integração com o app "Minhas Finanças" (Supabase, função public.api()).
// O assistente entra com o PIN do usuário (como o app faz), guarda o token e chama:
//   carregar -> categorias, guia, renda, metas, lançamentos e compras no cartão
//   salvar   -> novo gasto (uid evita lançar em dobro)
// Sem internet, o gasto fica em finance_queue e é reenviado a cada 10 min.
import { config } from './config.js';

const SIX_HOURS = 6 * 3600_000;
const TEN_MIN = 10 * 60_000;
export const TIPOS = ['Necessidade', 'Desejo', 'Poupança/Dívida'];

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const mesNum = (m) => { const [y, mm] = m.split('-').map(Number); return y * 12 + mm - 1; };
const parcBase = (c) => Math.floor((c.valor * 100) / c.parcelas) / 100;
const parcela = (c, k) => { const b = parcBase(c); return k === 0 ? Math.round((c.valor - b * (c.parcelas - 1)) * 100) / 100 : b; };

/** Ajusta a categoria para uma da lista do app (sem acento/maiúscula); senão "Outros". */
export function resolveCategory(cats, cat) {
  if (!cats.length) return cat || 'Outros';
  const a = norm(cat);
  return cats.find((c) => norm(c) === a)
    || (a && cats.find((c) => norm(c).includes(a) || a.includes(norm(c))))
    || cats.find((c) => norm(c) === 'outros') || cats[cats.length - 1];
}

export const typeOf = (guia, cat) => { const g = guia.find((x) => x.cat === cat); return g && TIPOS.includes(g.tipo) ? g.tipo : ''; };

/** Resumo do mês igual ao app: gastos à vista + parcela do mês das compras no cartão. */
export function computeResumo(d, mes, cache) {
  const tipoDe = (cat) => typeOf(cache.guia, cat);
  const resolveCat = (cat) => resolveCategory(cache.categorias, cat);

  function prepare(l) {
    const cat = resolveCat(l.cat);
    return { data: l.data, desc: l.desc, cat, sub: l.sub || '', tipo: tipoDe(cat), valor: Math.round(l.valor * 100) / 100 };
  }

  /** Lança uma despesa. Retorna {ok, cat, tipo} ou {ok:false, queued:true, erro}. */
  async function lancar(lancamento, ref) {
    if (!enabled) return { ok: false, disabled: true };
    await refresh();
    const l = prepare(lancamento);
    const uid = String(ref).slice(0, 64);
    try {
      absorb(await call('salvar', { uid, ...l }));
      db.financeEnqueue(uid, l);
      db.financeDone(uid);
      return { ok: true, cat: l.cat, tipo: l.tipo };
    } catch (err) {
      db.financeEnqueue(uid, l, err.message);
      return { ok: false, queued: true, erro: err.message, cat: l.cat, tipo: l.tipo };
    }
  }

  /** Reenvia a fila (chamado pelo agendador a cada minuto; age a cada 10 min). */
  async function tick(force = false) {
    if (!enabled) return;
    if (!force && Date.now() - lastFlush < TEN_MIN) return;
    lastFlush = Date.now();
    for (const item of db.financePending()) {
      try {
        absorb(await call('salvar', { uid: item.ref, ...item.payload }));
        db.financeDone(item.ref);
      } catch (err) {
        db.financeFail(item.ref, err.message);
        break;
      }
    }
  }

  async function resumo(mes) {
    const d = absorb(await call('carregar'));
    return computeResumo(d, mes, cache);
  }

  return { enabled, refresh, lancar, tick, resumo, categories: () => cache };
}
