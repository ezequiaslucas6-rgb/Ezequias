import { config } from './config.js';

const nf = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/** R$ 1.234,56 (sem espaço não-separável) */
export const brl = (n) => nf.format(n).replace(/\u00a0/g, ' ');

export const hasAmount = (a) => typeof a === 'number' && Number.isFinite(a);

export const isHighValue = (amount) =>
  config.highValueThreshold > 0 && hasAmount(amount) && amount >= config.highValueThreshold;

/** Marcador de destaque para valor alto (ou string vazia). */
export function highValueTag(amount) {
  if (!isHighValue(amount)) return '';
  return `⚠️ *VALOR ALTO* — ${brl(amount)} (limite: ${brl(config.highValueThreshold)})`;
}

/** Texto curto do valor para listas: "R$ 249,90" | "R$ ? (sem valor)" */
export const amountLabel = (amount) => (hasAmount(amount) ? brl(amount) : 'valor não informado');

/** Remove espaços extras e limita tamanho. */
export const clean = (s, max = 200) =>
  String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Normaliza texto para busca (sem acento, minúsculo, sem pontuação). */
export const normalize = (s) =>
  String(s ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
