// Telegram Bot API (oficial): enviar texto, baixar arquivos e conferir o segredo do webhook.
import { Buffer } from 'node:buffer';
import { config } from './config.js';

const api = (method) => `https://api.telegram.org/bot${config.tgToken}/${method}`;

async function call(method, body) {
  const res = await fetch(api(method), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({}));
  if (!j.ok) {
    const e = new Error(j.description || `Telegram respondeu ${res.status}`);
    e.code = j.error_code;
    throw e;
  }
  return j.result;
}

/** Segredo que o Telegram manda em cada chamada do webhook (derivado do token: nada a mais para cadastrar). */
export async function webhookSecret() {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`webhook:${config.tgToken}`));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 48);
}

export async function validSecret(header) {
  if (!config.tgToken || !header) return false;
  const want = await webhookSecret();
  if (header.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ header.charCodeAt(i);
  return diff === 0;
}

/** Liga o bot a esta função (chamado uma vez por /assistente?setup=1). */
export async function setWebhook(url) {
  await call('setWebhook', {
    url, secret_token: await webhookSecret(), allowed_updates: ['message'], drop_pending_updates: true,
  });
  await call('setMyCommands', {
    commands: [
      { command: 'hoje', description: 'O que tenho para hoje' },
      { command: 'semana', description: 'Resumo da semana' },
      { command: 'pendencias', description: 'Todas as pendências' },
      { command: 'financas', description: 'Resumo do mês no app' },
    ],
  }).catch(() => {});
  return call('getMe', {});
}

/**
 * Envia texto. As mensagens usam *negrito* e _itálico_ (Markdown do Telegram); se algum caractere
 * quebrar a formatação, reenvia como texto simples para a mensagem nunca se perder.
 */
export async function sendText(chatId, text, extra = {}) {
  const parts = String(text).match(/[\s\S]{1,4000}/g) || [''];
  for (const t of parts) {
    try {
      await call('sendMessage', { chat_id: chatId, text: t, parse_mode: 'Markdown', ...extra });
    } catch (err) {
      if (err.code !== 400) throw err;
      await call('sendMessage', { chat_id: chatId, text: t.replace(/[*_`]/g, ''), ...extra });
    }
  }
}

/** Pede o número de telefone (botão do próprio Telegram) para saber se é "Eu" ou "Esposa". */
export const askContact = (chatId, text) => sendText(chatId, text, {
  reply_markup: {
    keyboard: [[{ text: '📱 Compartilhar meu número', request_contact: true }]],
    resize_keyboard: true, one_time_keyboard: true,
  },
});

export const removeKeyboard = { reply_markup: { remove_keyboard: true } };

export async function typing(chatId) {
  try { await call('sendChatAction', { chat_id: chatId, action: 'typing' }); } catch { /* opcional */ }
}

/** Baixa um arquivo (áudio, foto, PDF) e devolve base64. O Telegram entrega até 20 MB para bots. */
export async function downloadFile(fileId, size = 0) {
  if (Number(size) > 18 * 1024 * 1024) return { tooBig: true };
  const f = await call('getFile', { file_id: fileId });
  if (!f?.file_path) throw new Error('Não consegui baixar o arquivo do Telegram.');
  const res = await fetch(`https://api.telegram.org/file/bot${config.tgToken}/${f.file_path}`);
  if (!res.ok) throw new Error(`Falha ao baixar o arquivo (${res.status}).`);
  return { base64: Buffer.from(await res.arrayBuffer()).toString('base64'), path: f.file_path };
}
