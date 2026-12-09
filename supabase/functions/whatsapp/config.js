// Configuração da versão na nuvem (Supabase Edge Function): tudo vem dos "Secrets" da função.
const env = (k, d = '') => (globalThis.Deno?.env.get(k) ?? d);
const num = (v, d) => { const n = Number(String(v ?? '').replace(',', '.')); return String(v ?? '').trim() !== '' && Number.isFinite(n) ? n : d; };
const time = (v, d) => (/^\d{2}:\d{2}$/.test(String(v || '')) ? v : d);

export const config = {
  geminiApiKey: env('GEMINI_API_KEY'),
  geminiModel: env('GEMINI_MODEL', 'gemini-3.5-flash-lite'),
  tz: env('APP_TZ', 'America/Porto_Velho'),
  highValueThreshold: Math.max(0, num(env('HIGH_VALUE_ALERT_THRESHOLD'), 1000)),
  morningTime: time(env('MORNING_SUMMARY_TIME'), '07:30'),
  weeklyTime: time(env('WEEKLY_SUMMARY_TIME'), '18:00'),
  monthlyTime: time(env('MONTHLY_SUMMARY_TIME'), '20:00'),
  dueReminderTime: time(env('DUE_REMINDER_TIME'), '08:30'),
  advanceReminderTime: time(env('ADVANCE_REMINDER_TIME'), '09:00'),
  defaultReminderTime: time(env('DEFAULT_REMINDER_TIME'), '09:00'),
  advanceDays: Math.max(1, Math.round(num(env('ADVANCE_DAYS'), 2))),

  // WhatsApp Cloud API (Meta)
  waToken: env('WA_TOKEN'),
  waPhoneId: env('WA_PHONE_NUMBER_ID'),
  waVerifyToken: env('WA_VERIFY_TOKEN'),
  waAppSecret: env('WA_APP_SECRET'),
  waTemplate: env('WA_TEMPLATE', 'lembrete_assistente'),
  waTemplateLang: env('WA_TEMPLATE_LANG', 'pt_BR'),
  graphVersion: env('GRAPH_VERSION', 'v23.0'),
  cronSecret: env('CRON_SECRET'),
  dbUrl: env('SUPABASE_DB_URL'),
};
