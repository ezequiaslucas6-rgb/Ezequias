// Integração direta com as tabelas do Minhas Finanças (mesmo banco): gastos entram em "lancamentos"
// com quem = usuário que mandou a mensagem.
import { computeResumo, resolveCategory, typeOf } from './finance.js';

export function createFinanceCloud(sql, usuario) {
  let cache = { categorias: [], guia: [], renda: 0, metas: [0.5, 0.3, 0.2], at: 0 };

  async function refresh() {
    if (cache.categorias.length && Date.now() - cache.at < 60_000) return cache;
    const guia = await sql`select cat, tipo, exemplos as ex from guia order by ordem`;
    const [aj] = await sql`select renda::float8 as renda, metas from ajustes where id = 1`;
    const metas = Array.isArray(aj?.metas) && aj.metas.length === 3 ? aj.metas.map(Number) : [0.5, 0.3, 0.2];
    cache = { categorias: guia.map((g) => g.cat), guia: [...guia], renda: Number(aj?.renda) || 0, metas, at: Date.now() };
    return cache;
  }

  async function lancar(l, ref) {
    await refresh();
    const cat = resolveCategory(cache.categorias, l.cat);
    const tipo = typeOf(cache.guia, cat);
    const r = await sql`insert into lancamentos (uid, data, descricao, categoria, subcategoria, tipo, valor, quem)
      values (${String(ref).slice(0, 64)}, ${l.data}, ${String(l.desc || '').slice(0, 200)}, ${cat}, ${String(l.sub || '').slice(0, 100)},
              ${tipo}, round(${l.valor}::numeric, 2), ${usuario})
      on conflict (uid) do nothing`;
    return { ok: true, cat, tipo, duplicado: r.count === 0 };
  }

  async function resumo(mes) {
    await refresh();
    const [a, b] = mes.split('-').map(Number);
    const ini = `${mes}-01`;
    const fim = `${b === 12 ? a + 1 : a}-${String(b === 12 ? 1 : b + 1).padStart(2, '0')}-01`;
    const lancamentos = await sql`select to_char(data, 'YYYY-MM-DD') as data, categoria as cat, tipo, valor::float8 as valor
      from lancamentos where data >= ${ini} and data < ${fim}`;
    let compras = [];
    try {
      compras = await sql`select to_char(mes, 'YYYY-MM') as mes, valor::float8 as valor, parcelas, categoria as cat, tipo from compras_cartao`;
    } catch { /* app sem cartões */ }
    return computeResumo({ lancamentos, compras }, mes, cache);
  }

  return { enabled: true, refresh, lancar, resumo, tick: async () => {}, categories: () => cache };
}
