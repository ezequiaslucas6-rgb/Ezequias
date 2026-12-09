-- Assistente do WhatsApp dentro do Supabase (versão 4.0).
-- Tarefas, lembretes e boletos do bot ficam aqui, ao lado dos gastos do app.
-- Rode este arquivo inteiro no SQL Editor (depois das migrações anteriores).

alter table public.usuarios
  add column if not exists telefone text,   -- número com DDI+DDD, só dígitos (ex.: 5569999619065)
  add column if not exists wa_id text;      -- como o WhatsApp identifica o número (preenchido sozinho)

create table public.bot_tarefas (
  id bigint generated always as identity primary key,
  usuario text not null references public.usuarios(id) on delete cascade,
  titulo text not null,
  notas text,
  status text not null default 'pending' check (status in ('pending','done')),
  criado_em timestamptz not null default now(),
  concluido_em timestamptz
);
create index bot_tarefas_usuario_idx on public.bot_tarefas (usuario, status);

-- tipo: LEMBRETE | BOLETO_AVISO (aviso prévio) | BOLETO_VENCIMENTO (dia do vencimento)
-- Aviso prévio e vencimento do mesmo boleto têm o mesmo grupo, valor e vencimento.
create table public.bot_lembretes (
  id bigint generated always as identity primary key,
  usuario text not null references public.usuarios(id) on delete cascade,
  tipo text not null default 'LEMBRETE' check (tipo in ('LEMBRETE','BOLETO_AVISO','BOLETO_VENCIMENTO')),
  grupo text,
  titulo text not null,
  descricao text,
  valor double precision,
  notas text,
  categoria text,
  avisar_em timestamptz not null,
  vencimento timestamptz,
  status text not null default 'pending' check (status in ('pending','done')),
  notificado_em timestamptz,
  criado_em timestamptz not null default now(),
  concluido_em timestamptz
);
create index bot_lembretes_disparo_idx on public.bot_lembretes (status, notificado_em, avisar_em);
create index bot_lembretes_usuario_idx on public.bot_lembretes (usuario, tipo, status);
create index bot_lembretes_grupo_idx on public.bot_lembretes (grupo);

create table public.bot_mensagens (id text primary key, em timestamptz not null default now());
create table public.bot_jobs (job text not null, chave text not null, em timestamptz not null default now(), primary key (job, chave));
create table public.bot_kv (k text primary key, v text);

alter table public.bot_tarefas enable row level security;
alter table public.bot_lembretes enable row level security;
alter table public.bot_mensagens enable row level security;
alter table public.bot_jobs enable row level security;
alter table public.bot_kv enable row level security;
revoke all on public.bot_tarefas, public.bot_lembretes, public.bot_mensagens, public.bot_jobs, public.bot_kv from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Contas a pagar no app: listar, criar, marcar como paga (vira gasto) e excluir.
-- Mesma regra de login do api(): só funciona com a sessão do PIN.
-- ---------------------------------------------------------------------------
create function public.contas_lista_()
returns jsonb language sql stable security definer set search_path = public as $f$
  select coalesce(jsonb_agg(c order by c->>'status' desc, c->>'vencimento'), '[]'::jsonb) from (
    select jsonb_build_object(
      'grupo', grupo,
      'id', max(id) filter (where tipo = 'BOLETO_VENCIMENTO'),
      'desc', max(descricao), 'valor', max(valor), 'categoria', coalesce(max(categoria), ''),
      'vencimento', to_char(max(vencimento) at time zone 'America/Porto_Velho', 'YYYY-MM-DD'),
      'notas', coalesce(max(notas), ''),
      'quem', max(usuario),
      'status', case when bool_and(status = 'done') then 'done' else 'pending' end,
      'pago_em', to_char(max(concluido_em) at time zone 'America/Porto_Velho', 'YYYY-MM-DD')) as c
    from bot_lembretes
    where tipo in ('BOLETO_AVISO','BOLETO_VENCIMENTO')
    group by grupo
    having bool_or(status = 'pending') or max(concluido_em) > now() - interval '62 days'
  ) x
$f$;

create function public.contas_pagar_(p_grupo text, p_usuario text) returns jsonb
language plpgsql security definer set search_path = public as $f$
declare b record; cat text; tp text;
begin
  select max(descricao) as descricao, max(valor) as valor, max(categoria) as categoria, bool_or(status = 'pending') as aberto
    into b from bot_lembretes where grupo = p_grupo and tipo in ('BOLETO_AVISO','BOLETO_VENCIMENTO');
  if b.descricao is null then raise exception 'Essa conta não existe mais. Atualize e tente de novo.'; end if;
  update bot_lembretes set status = 'done', concluido_em = now() where grupo = p_grupo and status = 'pending';
  if b.valor is not null and b.valor > 0 then
    select g.cat, g.tipo into cat, tp from guia g where lower(g.cat) = lower(coalesce(b.categoria, '')) limit 1;
    if cat is null then
      select g.cat, g.tipo into cat, tp from guia g where g.cat = 'Contas' limit 1;
    end if;
    insert into lancamentos (uid, data, descricao, categoria, subcategoria, tipo, valor, quem)
    values ('boleto:' || p_grupo, (now() at time zone 'America/Porto_Velho')::date, left(b.descricao, 200),
            coalesce(cat, 'Outros'), 'Boleto', case when tp in ('Necessidade','Desejo','Poupança/Dívida') then tp else '' end,
            round(b.valor::numeric, 2), p_usuario)
    on conflict (uid) do nothing;
  end if;
  return jsonb_build_object('lancado', b.valor is not null and b.valor > 0);
end $f$;

create function public.api_contas(acao text, token text default null, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = public, extensions as $f$
declare
  usuario text;
  a jsonb := coalesce(dados, '{}');
  venc date; dias int; grupo text; v double precision;
  t_venc timestamptz; t_aviso timestamptz;
begin
  begin
    select s.usuario_id into usuario from sessoes s
     where s.token_hash = encode(digest(coalesce(token, ''), 'sha256'), 'hex') and s.expira_em > now();
    if usuario is null then raise exception 'AUTH:Sessão expirada. Entre de novo.'; end if;

    if acao = 'criar' then
      if trim(coalesce(a->>'desc', '')) = '' then raise exception 'Informe a descrição da conta.'; end if;
      if coalesce(a->>'vencimento', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'Data de vencimento inválida.'; end if;
      venc := (a->>'vencimento')::date;
      if coalesce(a->>'valor', '') <> '' then
        v := round((a->>'valor')::numeric, 2);
        if not (v > 0) or v >= 10000000 then raise exception 'Valor inválido.'; end if;
      end if;
      t_venc := (venc + time '08:30') at time zone 'America/Porto_Velho';
      dias := coalesce(nullif(a->>'aviso_dias', '')::int, 2);
      if t_venc - now() < interval '48 hours' then dias := 1; end if;
      t_aviso := ((venc - dias) + time '09:00') at time zone 'America/Porto_Velho';
      grupo := gen_random_uuid()::text;
      if t_aviso > now() then
        insert into bot_lembretes (usuario, tipo, grupo, titulo, descricao, valor, notas, categoria, avisar_em, vencimento)
        values (usuario, 'BOLETO_AVISO', grupo,
                'Aviso prévio: Vencimento em ' || dias || case when dias > 1 then ' dias - ' else ' dia - ' end || left(trim(a->>'desc'), 120),
                left(trim(a->>'desc'), 120), v, nullif(left(a->>'notas', 600), ''), nullif(a->>'categoria', ''), t_aviso, t_venc);
      end if;
      insert into bot_lembretes (usuario, tipo, grupo, titulo, descricao, valor, notas, categoria, avisar_em, vencimento)
      values (usuario, 'BOLETO_VENCIMENTO', grupo, left(trim(a->>'desc'), 120), left(trim(a->>'desc'), 120), v,
              nullif(left(a->>'notas', 600), ''), nullif(a->>'categoria', ''), greatest(t_venc, now() + interval '1 minute'), t_venc);
    elsif acao = 'pagar' then
      perform contas_pagar_(a->>'grupo', usuario);
    elsif acao = 'excluir' then
      delete from bot_lembretes where grupo = a->>'grupo' and status = 'pending';
    elsif acao <> 'listar' then
      raise exception 'Ação desconhecida.';
    end if;
    return jsonb_build_object('ok', true, 'dados', jsonb_build_object('contas', contas_lista_()));
  exception when others then
    if sqlerrm like 'AUTH:%' then
      return jsonb_build_object('ok', false, 'auth', true, 'erro', substr(sqlerrm, 6));
    end if;
    return jsonb_build_object('ok', false, 'erro', sqlerrm);
  end;
end $f$;

revoke all on function public.contas_lista_(), public.contas_pagar_(text, text), public.api_contas(text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.api_contas(text, text, jsonb) to anon, authenticated;
