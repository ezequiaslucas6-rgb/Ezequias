// Assistente pessoal no Telegram, rodando no Supabase.
//   POST /assistente               -> mensagens do bot (texto, áudio, foto, PDF), chamadas pelo Telegram
//   GET  /assistente?setup=1       -> liga o bot a esta função (abrir uma vez no navegador)
//   POST /assistente?cron=1        -> chamado a cada minuto pelo pg_cron: lembretes e resumos
import postgres from 'postgres';
import { config } from './config.js';
import { createAI } from './ai.js';
import { createHandlers } from './handlers.js';
import { createScheduler } from './scheduler.js';
import { createFinanceCloud } from './finance-cloud.js';
import { listUsers, makeDb, markProcessed } from './pgdb.js';
import { askContact, downloadFile, removeKeyboard, sendText, setWebhook, typing, validSecret } from './tg.js';

const sql = postgres(config.dbUrl, { prepare: false, max: 3, idle_timeout: 20 });
let ai: any = null; // criado só quando precisa (a função sobe mesmo sem GEMINI_API_KEY)
const getAi = () => (ai ??= createAI());

type User = { id: string; nome?: string; telefone: string; telegram_id?: string | null };

/** Compara telefones BR tolerando o "+" e o "9" extra depois do DDD. */
function samePhone(a: string, b: string) {
  const norm = (x: string) => {
    let d = String(x || '').replace(/\D/g, '');
    if (d.startsWith('55') && d.length === 13 && d[4] === '9') d = d.slice(0, 4) + d.slice(5);
    return d;
  };
  return !!norm(a) && norm(a) === norm(b);
}

function servicesFor(u: User) {
  const db = makeDb(sql, u.id);
  const finance = createFinanceCloud(sql, u.id);
  const historyStore = {
    load: async () => { try { return JSON.parse((await db.kvGet('history')) || '[]'); } catch { return []; } },
    save: (h: unknown) => db.kvSet('history', JSON.stringify(h)),
  };
  const handlers = createHandlers({ db, ai: getAi(), user: u.id, finance, historyStore } as any);
  return { db, finance, handlers };
}

// atalhos do menu do bot -> frase que o assistente entende
const COMANDOS: Record<string, string> = {
  '/hoje': 'o que tenho pra hoje?',
  '/semana': 'resumo da semana',
  '/pendencias': 'lista todas as minhas pendências',
  '/financas': 'como estão minhas finanças este mês?',
};

const BOAS_VINDAS = (nome: string) =>
  `Oi, ${nome}! 👋 Sou o assistente da casa.\n\n` +
  'Pode me mandar texto, áudio, foto ou PDF:\n' +
  '• "gastei 45 no mercado"\n• "me lembra sexta às 9h de ligar pro dentista"\n' +
  '• foto ou PDF de boleto (aviso 2 dias antes e no vencimento)\n• "quanto sobra esse mês?"';

// ---------------------------------------------------------------- mensagens recebidas
async function handleMessage(m: any, updateId: number) {
  if (m?.chat?.type !== 'private') return; // só conversa direta com o bot
  const chatId = String(m.chat.id);
  if (!(await markProcessed(sql, `tg:${updateId}`))) return;
  if (Date.now() / 1000 - Number(m.date || 0) > 3 * 86400) return;

  const users: User[] = await listUsers(sql);
  let u = users.find((x) => x.telegram_id === chatId);

  // vínculo: a pessoa compartilha o próprio número e ele precisa estar em usuarios.telefone
  if (m.contact) {
    if (String(m.contact.user_id || '') !== String(m.from?.id || '')) {
      await askContact(chatId, 'Use o botão abaixo para compartilhar o *seu* número.');
      return;
    }
    const dono = users.find((x) => samePhone(x.telefone, m.contact.phone_number));
    if (!dono) {
      await sendText(chatId, '⛔ Esse número não está cadastrado no app Minhas Finanças.', removeKeyboard);
      console.warn(`Telegram: número ${m.contact.phone_number} não está em usuarios.telefone`);
      return;
    }
    await sql`update usuarios set telegram_id = null where telegram_id = ${chatId} and id <> ${dono.id}`;
    await sql`update usuarios set telegram_id = ${chatId} where id = ${dono.id}`;
    await sendText(chatId, `✅ Pronto! ${BOAS_VINDAS(dono.nome || dono.id)}`, removeKeyboard);
    return;
  }

  if (!u) {
    await askContact(chatId, 'Olá! Para eu saber quem é você, toque no botão abaixo e compartilhe seu número de celular.');
    return;
  }

  let text = String(m.text ?? m.caption ?? '').trim();
  const cmd = text.split(/[\s@]/)[0].toLowerCase();
  if (cmd === '/start' || cmd === '/ajuda' || cmd === '/help') { await sendText(chatId, BOAS_VINDAS(u.nome || u.id)); return; }
  if (COMANDOS[cmd]) text = COMANDOS[cmd];

  let media: any = null;
  let reply = '';
  try {
    if (m.voice || m.audio) {
      const a = m.voice || m.audio;
      const d = await downloadFile(a.file_id, a.file_size);
      if (d.tooBig) reply = '⚠️ Esse áudio é grande demais (limite ~18 MB).';
      else media = { kind: 'audio', mimeType: String(a.mime_type || 'audio/ogg').split(';')[0], base64: d.base64 };
    } else if (m.photo?.length) {
      const p = m.photo[m.photo.length - 1]; // maior resolução
      const d = await downloadFile(p.file_id, p.file_size);
      if (d.tooBig) reply = '⚠️ Essa foto é grande demais (limite ~18 MB).';
      else media = { kind: 'image', mimeType: 'image/jpeg', base64: d.base64 };
    } else if (m.document) {
      const mime = String(m.document.mime_type || '').split(';')[0];
      if (!(mime === 'application/pdf' || mime.startsWith('image/'))) {
        reply = 'Ainda não sei ler esse tipo de arquivo. Envie texto, áudio, foto ou PDF de boleto.';
      } else {
        const d = await downloadFile(m.document.file_id, m.document.file_size);
        if (d.tooBig) reply = '⚠️ Esse arquivo é grande demais (limite ~18 MB).';
        else media = { kind: mime === 'application/pdf' ? 'document' : 'image', mimeType: mime, base64: d.base64 };
      }
    } else if (m.video || m.video_note || m.sticker || m.location || m.animation) {
      reply = 'Ainda não sei ler isso. Envie texto, áudio, foto ou PDF de boleto.';
    } else if (!text) {
      return;
    }
    if (!reply) {
      await typing(chatId);
      reply = await servicesFor(u).handlers.handleMessage({ text, media, timestamp: Number(m.date) });
    }
  } catch (err) {
    console.error('Erro ao processar mensagem:', err);
    reply = '⚠️ Tive um problema para processar isso agora. Tente de novo em instantes.';
  }
  if (reply) await sendText(chatId, reply);
}

// ---------------------------------------------------------------- agendador (pg_cron)
async function runCron() {
  const conn = await sql.reserve();
  try {
    const [{ ok }] = await conn`select pg_try_advisory_lock(887766) as ok`;
    if (!ok) return 'ocupado';
    try {
      for (const u of (await listUsers(sql)) as User[]) {
        if (!u.telegram_id) continue; // ainda não falou com o bot
        const db = makeDb(sql, u.id);
        const chat = { isConnected: () => true, sendToUser: (t: string) => sendText(u.telegram_id, t) };
        const scheduler = createScheduler({ db, user: u.id, wa: chat, log: console } as any);
        await scheduler.tick();
      }
    } finally {
      await conn`select pg_advisory_unlock(887766)`;
    }
    return 'ok';
  } finally {
    conn.release();
  }
}

// ---------------------------------------------------------------- HTTP
Deno.serve(async (req) => {
  const url = new URL(req.url);

  if (req.method === 'GET') {
    if (!url.searchParams.has('setup')) return new Response('Assistente ativo.');
    if (!config.tgToken) return new Response('Falta o segredo TELEGRAM_BOT_TOKEN nas Edge Functions.', { status: 500 });
    try {
      const self = `https://${url.host}/functions/v1/assistente`;
      const me = await setWebhook(self);
      return new Response(`✅ Bot @${me.username} ligado ao assistente. Agora abra t.me/${me.username} e mande /start.`,
        { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    } catch (err) {
      return new Response(`Não consegui ligar o bot: ${(err as Error).message}`, { status: 500 });
    }
  }
  if (req.method !== 'POST') return new Response('método não permitido', { status: 405 });

  if (url.searchParams.has('cron')) {
    if (!config.cronSecret || req.headers.get('x-cron-secret') !== config.cronSecret) return new Response('não autorizado', { status: 401 });
    try { return new Response(await runCron()); } catch (err) { console.error('cron:', err); return new Response('erro', { status: 500 }); }
  }

  if (!(await validSecret(req.headers.get('x-telegram-bot-api-secret-token')))) return new Response('não autorizado', { status: 401 });
  let body: any;
  try { body = await req.json(); } catch { return new Response('ok'); }
  // responde rápido para o Telegram e processa em segundo plano
  const job = (body?.message ? handleMessage(body.message, body.update_id) : Promise.resolve())
    .catch((e) => console.error('Falha na mensagem', body?.update_id, e));
  // @ts-ignore EdgeRuntime existe no Supabase
  if (globalThis.EdgeRuntime?.waitUntil) globalThis.EdgeRuntime.waitUntil(job); else await job;
  return new Response('ok');
});
