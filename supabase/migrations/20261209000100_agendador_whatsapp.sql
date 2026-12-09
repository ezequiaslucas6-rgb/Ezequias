-- Agendador do assistente: a cada minuto chama a função "whatsapp" para disparar lembretes e resumos.
-- Rode DEPOIS de publicar a função. Troque COLE_AQUI_O_CRON_SECRET pelo mesmo valor do segredo CRON_SECRET da função
-- (este repositório é público: nunca grave o segredo de verdade aqui).
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('assistente-whatsapp') where exists (select 1 from cron.job where jobname = 'assistente-whatsapp');
select cron.schedule('assistente-whatsapp', '* * * * *', $cron$
  select net.http_post(
    url := 'https://eugdnwdhhzcqmdlszwzj.supabase.co/functions/v1/whatsapp?cron=1',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'COLE_AQUI_O_CRON_SECRET'),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000)
$cron$);
