-- Assistente no Telegram (substitui o WhatsApp da Meta).
-- telegram_id = conversa da pessoa com o bot; é preenchido sozinho quando ela compartilha o número
-- cadastrado em usuarios.telefone.
alter table public.usuarios add column if not exists telegram_id text;
create unique index if not exists usuarios_telegram_id_idx on public.usuarios (telegram_id) where telegram_id is not null;
