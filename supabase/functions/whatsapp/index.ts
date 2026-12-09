// Assistente pessoal no WhatsApp oficial (Cloud API da Meta), rodando no Supabase.
//   GET  /whatsapp                 -> verificação do webhook pela Meta
//   POST /whatsapp                 -> mensagens recebidas (texto, áudio, foto, PDF)
//   POST /whatsapp?cron=1          -> chamado a cada minuto pelo pg_cron: lembretes e resumos
import postgres from 'postgres';
import { config } from './config.js';
import { createAI } from './ai.js';
import { createHandlers } from './handlers.js';
import { createScheduler } from './scheduler.js';
import { createFinanceCloud } from './finance-cloud.js';
import { listUsers, makeDb, markProcessed } from './pgdb.js';
import { downloadMedia, markRead, sendText, validSignature } from './wa.js';

const sql = postgres(config.dbUrl, { prepare: false, max: 3, idle_timeout: 20 });
const ai = createAI();

/** Compara telefones BR tolerando o "9" extra depois do DDD. */
function samePhone(a: string, b: string) {
  const norm = (x: string) => {
    let d = String(x || '').replace(/\D/g, '');
    if (d.startsWith('55') && d.length === 13 && d[4] === '9') d = d.slice(0, 4) + d.slice(5);
    return d;
  };
  return !!norm(a) && norm(a) === norm(b);
}

const destino = (u: { wa_id?: string; telefone: string }) => u.wa_id || u.telefone;

function servicesFor(u: { id: string; telefone: string; wa_id?: string }) {
  const db = makeDb(sql, u.id);
  const finance = createFinanceCloud(sql, u.id);
  const historyStore = {
    load: async () => { try { return JSON.parse((await db.kvGet('history')) || '[]'); } catch { return []; } },
    save: (h: unknown) => db.kvSet('history', JSON.stringify(h)),
  };
  const handlers = createHandlers({ db, ai, user: u.id, finance, historyStore } as any);
  return { db, finance, handlers };
}

// ---------------------------------------------------------------- mensagens recebidas
async function handleIncoming(m: any) {
  const users = await listUsers(sql);
  const u = users.find((x: any) => samePhone(x.telefone, m.from) || (x.wa_id && x.wa_id === m.from));
  if (!u) { console.warn(`Mensagem de ${m.from} ignorada: número não cadastrado em usuarios.telefone`); return; }
  if (!(await markProcessed(sql, m.id))) return;
  if (u.wa_id !== m.from) { await sql`update usuarios set wa_id = ${m.from} where id = ${u.id}`; u.wa_id = m.from; }
  if (Date.now() / 1000 - Number(m.timestamp || 0) > 3 * 86400) return;
  markRead(m.id);

  let text = '';
  let media: any = null;
  let reply = '';
  try {
    if (m.type === 'text') text = m.text?.body || '';
    else if (m.type === 'image' || m.type === 'audio' || m.type === 'document') {
      const info = m[m.type];
      text = info?.caption || '';
      const mime = String(info?.mime_type || '').split(';')[0].trim();
      if (m.type === 'document' && !(mime === 'application/pdf' || mime.startsWith('image/'))) {
        reply = 'Ainda não sei ler esse tipo de arquivo. Envie texto, áudio, foto ou PDF de boleto.';
      } else {
        const d = await downloadMedia(info.id);
        if (d.tooBig) reply = '⚠️ Esse arquivo é grande demais (limite ~18 MB).';
        else media = { kind: m.type, mimeType: d.mimeType || mime, base64: d.base64 };
      }
    } else if (['video', 'sticker', 'location', 'contacts'].includes(m.type)) {
      reply = 'Ainda não sei ler isso. Envie texto, áudio, foto ou PDF de boleto.';
    } else {
      return; // reações, botões, mensagens de sistema...
    }
    if (!reply) {
      if (!text.trim() && !media) return;
      reply = await servicesFor(u).handlers.handleMessage({ text: text.trim(), media, timestamp: Number(m.timestamp) });
    }
  } catch (err) {
    console.error('Erro ao processar mensagem:', err);
    reply = '⚠️ Tive um problema para processar isso agora. Tente de novo em instantes.';
  }
  if (reply) await sendText(destino(u), reply);
}

async function handleWebhook(body: any) {
  for (const entry of body?.entry || []) {
    for (const ch of entry?.changes || []) {
      for (const m of ch?.value?.messages || []) {
        try { await handleIncoming(m); } catch (err) { console.error('Falha na mensagem', m?.id, err); }
      }
    }
  }
}

// ---------------------------------------------------------------- agendador (pg_cron)
async function runCron() {
  const conn = await sql.reserve();
  try {
    const [{ ok }] = await conn`select pg_try_advisory_lock(887766) as ok`;
    if (!ok) return 'ocupado';
    try {
      for (const u of await listUsers(sql)) {
        const { db } = servicesFor(u);
        const wa = { isConnected: () => true, sendToUser: (t: string) => sendText(destino(u), t) };
        const scheduler = createScheduler({ db, user: u.id, wa, log: console } as any);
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
    const ok = url.searchParams.get('hub.mode') === 'subscribe' && config.waVerifyToken
      && url.searchParams.get('hub.verify_token') === config.waVerifyToken;
    return ok ? new Response(url.searchParams.get('hub.challenge') || '') : new Response('Assistente ativo.', { status: ok ? 200 : 403 });
  }
  if (req.method !== 'POST') return new Response('método não permitido', { status: 405 });

  if (url.searchParams.has('cron')) {
    if (!config.cronSecret || req.headers.get('x-cron-secret') !== config.cronSecret) return new Response('não autorizado', { status: 401 });
    try { return new Response(await runCron()); } catch (err) { console.error('cron:', err); return new Response('erro', { status: 500 }); }
  }

  const raw = await req.text();
  if (!(await validSignature(raw, req.headers.get('x-hub-signature-256')))) return new Response('assinatura inválida', { status: 401 });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return new Response('ok'); }
  // responde rápido para a Meta e processa em segundo plano
  const job = handleWebhook(body).catch((e) => console.error(e));
  // @ts-ignore EdgeRuntime existe no Supabase
  if (globalThis.EdgeRuntime?.waitUntil) globalThis.EdgeRuntime.waitUntil(job); else await job;
  return new Response('ok');
});
