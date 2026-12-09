// WhatsApp Cloud API (oficial da Meta): enviar texto, baixar mídia, validar assinatura do webhook.
import { Buffer } from 'node:buffer';
import { config } from './config.js';

const graph = (path) => `https://graph.facebook.com/${config.graphVersion}/${path}`;
const auth = () => ({ Authorization: `Bearer ${config.waToken}` });

/** Texto em uma linha, como os parâmetros de modelo exigem (sem quebras e sem 4+ espaços seguidos). */
export const oneLine = (t) => String(t).replace(/\s*\n+\s*/g, ' · ').replace(/\s{4,}/g, '   ').slice(0, 1000);

async function post(body) {
  const res = await fetch(graph(`${config.waPhoneId}/messages`), {
    method: 'POST',
    headers: { ...auth(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', ...body }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(j?.error?.message || `WhatsApp respondeu ${res.status}`);
    e.code = j?.error?.code;
    throw e;
  }
  return j;
}

// Códigos da Meta que significam "fora da janela de 24 h: só mensagem de modelo"
const NEEDS_TEMPLATE = new Set([131047, 131026, 470]);

/**
 * Envia texto. Se a janela de 24 h estiver fechada (a pessoa não falou com o bot no último dia),
 * manda o modelo aprovado "lembrete_assistente" com o texto como parâmetro.
 */
export async function sendText(to, text, { forceTemplate = false } = {}) {
  if (!forceTemplate) {
    try {
      return await post({ to, type: 'text', text: { body: String(text).slice(0, 4000), preview_url: false } });
    } catch (err) {
      if (!NEEDS_TEMPLATE.has(Number(err.code))) throw err;
    }
  }
  return post({
    to, type: 'template',
    template: {
      name: config.waTemplate, language: { code: config.waTemplateLang },
      components: [{ type: 'body', parameters: [{ type: 'text', text: oneLine(text) }] }],
    },
  });
}

export async function markRead(messageId) {
  try { await post({ status: 'read', message_id: messageId }); } catch { /* opcional */ }
}

/** Baixa a mídia de uma mensagem (áudio, foto, PDF) e devolve base64. */
export async function downloadMedia(mediaId) {
  const meta = await (await fetch(graph(mediaId), { headers: auth() })).json();
  if (!meta?.url) throw new Error('Não consegui baixar a mídia do WhatsApp.');
  if (Number(meta.file_size) > 18 * 1024 * 1024) return { tooBig: true };
  const bin = await (await fetch(meta.url, { headers: auth() })).arrayBuffer();
  return { mimeType: String(meta.mime_type || '').split(';')[0].trim(), base64: Buffer.from(bin).toString('base64') };
}

/** Confere o cabeçalho X-Hub-Signature-256 (se WA_APP_SECRET estiver configurado). */
export async function validSignature(raw, header) {
  if (!config.waAppSecret) return true;
  if (!header?.startsWith('sha256=')) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(config.waAppSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)));
  const hex = [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
  const got = header.slice(7);
  if (got.length !== hex.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}
