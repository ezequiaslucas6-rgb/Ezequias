// Regras do app "Minhas Finanças" usadas pelo assistente: categorias, tipos (50-30-20)
// e o resumo do mês (gastos à vista + parcela do mês das compras no cartão), igual ao app.
export const TIPOS = ['Necessidade', 'Desejo', 'Poupança/Dívida'];

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const mesNum = (m) => { const [y, mm] = String(m).split('-').map(Number); return y * 12 + mm - 1; };
const parcBase = (c) => Math.floor((c.valor * 100) / c.parcelas) / 100;
const parcela = (c, k) => { const b = parcBase(c); return k === 0 ? Math.round((c.valor - b * (c.parcelas - 1)) * 100) / 100 : b; };
const parcelaNoMes = (c, m) => { const k = mesNum(m) - mesNum(c.mes); return k >= 0 && k < c.parcelas ? k : -1; };
const r2 = (n) => Math.round(n * 100) / 100;

/** Ajusta a categoria para uma da lista do app (sem acento/maiúscula); senão "Outros". */
export function resolveCategory(cats, cat) {
  if (!cats.length) return cat || 'Outros';
  const a = norm(cat);
  return cats.find((c) => norm(c) === a)
    || (a && cats.find((c) => norm(c).includes(a) || a.includes(norm(c))))
    || cats.find((c) => norm(c) === 'outros') || cats[cats.length - 1];
}

export const typeOf = (guia, cat) => { const g = guia.find((x) => x.cat === cat); return g && TIPOS.includes(g.tipo) ? g.tipo : ''; };

/**
 * Resumo do mês igual ao app: gastos à vista + parcela do mês das compras no cartão.
 * d = { lancamentos: [{data, cat, tipo, valor}], compras: [{mes, valor, parcelas, cat, tipo}] }
 * Retorna { renda, total, cartao, qtd, porTipo, porCat, metas: {Necessidade: 0.5, ...} }.
 */
export function computeResumo(d, mes, cache) {
  const tipoReal = (l) => (TIPOS.includes(l.tipo) ? l.tipo : typeOf(cache.guia, l.cat));
  const itens = (d.lancamentos || [])
    .filter((l) => String(l.data).slice(0, 7) === mes)
    .map((l) => ({ cat: l.cat || 'Outros', tipo: l.tipo, valor: Number(l.valor) || 0, cartao: false }));
  for (const c of d.compras || []) {
    const k = parcelaNoMes(c, mes);
    if (k >= 0) itens.push({ cat: c.cat || 'Outros', tipo: c.tipo, valor: parcela(c, k), cartao: true });
  }
  const porTipo = {};
  const porCat = {};
  let total = 0;
  let cartao = 0;
  for (const l of itens) {
    total += l.valor;
    if (l.cartao) cartao += l.valor;
    const t = tipoReal(l);
    if (t) porTipo[t] = (porTipo[t] || 0) + l.valor;
    porCat[l.cat] = (porCat[l.cat] || 0) + l.valor;
  }
  for (const k of Object.keys(porTipo)) porTipo[k] = r2(porTipo[k]);
  for (const k of Object.keys(porCat)) porCat[k] = r2(porCat[k]);
  const metas = Object.fromEntries(TIPOS.map((t, i) => [t, Number(cache.metas?.[i]) || 0]));
  return { renda: Number(cache.renda) || 0, total: r2(total), cartao: r2(cartao), qtd: itens.length, porTipo, porCat, metas };
}
