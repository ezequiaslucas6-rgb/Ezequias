-- Saldo em conta por conta (pedido de Ezequias em 2026-12-17).
-- Saldo em conta é o dinheiro real em cada conta, separado da "sobra do mês"
-- (renda do mês menos gastos lançados). Saldo nulo = a confirmar (não entra no total).
BEGIN;
CREATE TABLE IF NOT EXISTS public.contas_saldo (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nome text NOT NULL,
  dono text REFERENCES public.usuarios(id),
  saldo numeric(12,2),
  ordem int NOT NULL DEFAULT 0,
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (nome, dono)
);
INSERT INTO public.contas_saldo (nome, dono, saldo, ordem) VALUES
  ('Nubank', 'Eu', 193.46, 1),
  ('Nubank', 'Esposa', 0.00, 2),
  ('InfinitePay', 'Eu', 0.01, 3),
  ('Banco Pan', 'Eu', 0.00, 4),
  ('VA Alimentação', 'Eu', NULL, 5)
ON CONFLICT (nome, dono) DO NOTHING;

CREATE OR REPLACE FUNCTION public.dados_()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'lancamentos', coalesce((select jsonb_agg(jsonb_build_object(
        'linha', id, 'data', to_char(data, 'YYYY-MM-DD'), 'desc', descricao, 'cat', categoria,
        'sub', subcategoria, 'tipo', tipo, 'valor', valor, 'quem', coalesce(quem, ''),
        'natureza', natureza, 'recorrente', recorrente_id) order by data, id)
      from lancamentos), '[]'::jsonb),
    'recorrentes', coalesce((select jsonb_agg(jsonb_build_object(
        'id', id, 'desc', descricao, 'cat', categoria, 'sub', subcategoria, 'tipo', tipo,
        'valor', valor, 'dia', dia, 'quem', coalesce(quem, ''), 'ativo', ativo) order by dia, id)
      from recorrentes), '[]'::jsonb),
    'guia', coalesce((select jsonb_agg(jsonb_build_object('cat', cat, 'tipo', tipo, 'ex', exemplos) order by ordem)
      from guia), '[]'::jsonb),
    'categorias', coalesce((select jsonb_agg(cat order by ordem) from guia), '[]'::jsonb),
    'renda', (select renda from ajustes where id = 1),
    'metas', (select to_jsonb(metas) from ajustes where id = 1),
    'usuarios', (select jsonb_agg(jsonb_build_object('id', id, 'nome', nome) order by id desc) from usuarios),
    'cartoes', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'dono', coalesce(dono, ''),
        'limite', limite, 'dia_vencimento', dia_vencimento, 'dia_fechamento', dia_fechamento) order by ordem, id) from cartoes), '[]'::jsonb),
    'compras', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'cartao', cartao_id, 'mes', to_char(mes, 'YYYY-MM'),
        'data', to_char(data, 'YYYY-MM-DD'), 'desc', descricao, 'cat', categoria, 'sub', subcategoria, 'tipo', tipo,
        'valor', valor, 'parcelas', parcelas, 'quem', coalesce(quem, ''), 'uid', coalesce(uid,'')) order by mes, id)
      from compras_cartao), '[]'::jsonb),
    'saldos', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'dono', coalesce(dono, ''),
        'saldo', saldo, 'atualizado_em', to_char(atualizado_em at time zone 'America/Manaus', 'YYYY-MM-DD HH24:MI')) order by ordem, id) from contas_saldo), '[]'::jsonb),
    'url', ''
  )
$function$
;
CREATE OR REPLACE FUNCTION public.api(acao text, token text DEFAULT NULL::text, dados jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  u usuarios%rowtype;
  usuario text;
  t text;
  n bigint;
  l lancamentos%rowtype;
  a jsonb := coalesce(dados, '{}');
  m numeric[];
begin
  begin
    if acao = 'ping' then
      return jsonb_build_object('ok', true, 'dados', jsonb_build_object('app', 'Minhas Finanças',
        'usuarios', (select jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'configurado', pin_hash is not null) order by id desc) from usuarios)));
    end if;

    if acao = 'login' then
      select * into u from usuarios where id = a->>'usuario';
      if not found then raise exception 'AUTH:Usuário desconhecido.'; end if;
      if u.pin_hash is null then raise exception 'AUTH:O PIN de % ainda não foi criado.', u.nome; end if;
      if u.bloqueado_ate is not null and u.bloqueado_ate > now() then
        raise exception 'AUTH:Muitas tentativas erradas. Espere 15 minutos.';
      end if;
      if crypt(coalesce(a->>'pin', ''), u.pin_hash) <> u.pin_hash then
        update usuarios set
          bloqueado_ate = case when falhas + 1 >= 8 then now() + interval '15 minutes' else bloqueado_ate end,
          falhas = case when falhas + 1 >= 8 then 0 else falhas + 1 end
         where id = u.id;
        return jsonb_build_object('ok', false, 'auth', true, 'erro', 'PIN incorreto.');  -- sem raise, para o contador não ser desfeito
      end if;
      update usuarios set falhas = 0, bloqueado_ate = null where id = u.id;
      perform apagar_sessoes_(null);
      t := encode(gen_random_bytes(24), 'hex');
      insert into sessoes (token_hash, usuario_id) values (encode(digest(t, 'sha256'), 'hex'), u.id);
      return jsonb_build_object('ok', true, 'dados', jsonb_build_object('token', t,
        'usuario', jsonb_build_object('id', u.id, 'nome', u.nome)));
    end if;

    select s.usuario_id into usuario from sessoes s
     where s.token_hash = encode(digest(coalesce(token, ''), 'sha256'), 'hex') and s.expira_em > now();
    if usuario is null then raise exception 'AUTH:Sessão expirada. Entre de novo.'; end if;
    perform gerar_fixos_(to_char(now() at time zone 'America/Manaus', 'YYYY-MM'));
    perform gerar_fixos_(to_char((now() at time zone 'America/Manaus') + interval '1 month', 'YYYY-MM'));

    if acao = 'salvar' then
      perform validar_(a);
      if coalesce(a->>'uid', '') <> '' and exists (select 1 from lancamentos where uid = left(a->>'uid', 64)) then
        return jsonb_build_object('ok', true, 'dados', dados_());  -- reenvio do mesmo gasto
      end if;
      insert into lancamentos (uid, data, descricao, categoria, subcategoria, tipo, valor, quem, natureza)
      values (nullif(left(a->>'uid', 64), ''), (a->>'data')::date, left(coalesce(a->>'desc', ''), 200), left(a->>'cat', 60),
              left(coalesce(a->>'sub', ''), 100), left(coalesce(a->>'tipo', ''), 30), round((a->>'valor')::numeric, 2), usuario,
              case when a->>'natureza' = 'receita' then 'receita' else 'gasto' end);
    elsif acao in ('editar', 'excluir') then
      n := (a->>'linha')::bigint;
      select * into l from lancamentos where id = n for update;
      if not found
         or (a->'antes'->>'data') is distinct from to_char(l.data, 'YYYY-MM-DD')
         or round(coalesce((a->'antes'->>'valor')::numeric, 0) * 100) <> round(l.valor * 100)
         or trim(coalesce(a->'antes'->>'desc', '')) <> trim(l.descricao)
         or trim(coalesce(a->'antes'->>'cat', '')) <> trim(l.categoria) then
        raise exception 'Esse lançamento foi alterado por outra pessoa. Atualize e tente de novo.';
      end if;
      if acao = 'excluir' then
        perform apagar_lancamento_(n);
      else
        perform validar_(a->'novo');
        update lancamentos set data = (a->'novo'->>'data')::date, descricao = left(coalesce(a->'novo'->>'desc', ''), 200),
               categoria = left(a->'novo'->>'cat', 60), subcategoria = left(coalesce(a->'novo'->>'sub', ''), 100),
               tipo = left(coalesce(a->'novo'->>'tipo', ''), 30), valor = round((a->'novo'->>'valor')::numeric, 2),
               natureza = case when a->'novo'->>'natureza' = 'receita' then 'receita' else 'gasto' end,
               atualizado_em = now()
         where id = n;
      end if;
    elsif acao = 'ajustes' then
      if not (coalesce((a->>'renda')::numeric, -1) >= 0) then raise exception 'Renda inválida.'; end if;
      select array_agg(x::numeric) into m from jsonb_array_elements_text(a->'metas') x;
      if m is null or array_length(m, 1) <> 3 or exists (select 1 from unnest(m) v where not (v >= 0 and v <= 1))
         or round((select sum(v) from unnest(m) v) * 100) <> 100 then
        raise exception 'As metas precisam somar 100%%.';
      end if;
      update ajustes set renda = round((a->>'renda')::numeric, 2), metas = m where id = 1;
    elsif acao = 'cartao_salvar' then
      if trim(coalesce(a->>'nome', '')) = '' then raise exception 'Informe o nome do cartão.'; end if;
      if not (coalesce((a->>'limite')::numeric, -1) >= 0) or (a->>'limite')::numeric >= 100000000 then
        raise exception 'Limite inválido.';
      end if;
      if coalesce(a->>'dia_vencimento', '') <> '' and (coalesce(a->>'dia_vencimento', '') !~ '^[0-9]{1,2}$' or (a->>'dia_vencimento')::int < 1 or (a->>'dia_vencimento')::int > 31) then
        raise exception 'Dia de vencimento precisa ser de 1 a 31.';
      end if;
      if coalesce(a->>'dono', '') <> '' and not exists (select 1 from usuarios where id = a->>'dono') then
        raise exception 'Dono do cartão desconhecido.';
      end if;
      if coalesce(a->>'id', '') = '' then
        insert into cartoes (nome, dono, limite, dia_vencimento, dia_fechamento, ordem)
        values (left(trim(a->>'nome'), 60), nullif(a->>'dono', ''), round((a->>'limite')::numeric, 2), nullif(a->>'dia_vencimento', '')::int, nullif(a->>'dia_fechamento', '')::int,
                coalesce((select max(ordem) from cartoes), 0) + 1);
      else
        update cartoes set nome = left(trim(a->>'nome'), 60), dono = nullif(a->>'dono', ''),
               limite = round((a->>'limite')::numeric, 2), dia_vencimento = nullif(a->>'dia_vencimento', '')::int, dia_fechamento = nullif(a->>'dia_fechamento', '')::int
         where id = (a->>'id')::bigint;
        if not found then raise exception 'Esse cartão não existe mais. Atualize e tente de novo.'; end if;
      end if;
    elsif acao = 'cartao_excluir' then
      perform apagar_cartao_((a->>'id')::bigint);
    elsif acao = 'compra_salvar' then
      if not exists (select 1 from cartoes where id = (a->>'cartao')::bigint) then raise exception 'Escolha um cartão.'; end if;
      if coalesce(a->>'mes', '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'Mês da 1ª parcela inválido.'; end if;
      if not (coalesce((a->>'valor')::numeric, 0) > 0) then raise exception 'Informe um valor maior que zero.'; end if;
      if (a->>'valor')::numeric >= 10000000 then raise exception 'Valor alto demais.'; end if;
      if coalesce(a->>'parcelas', '') !~ '^[0-9]{1,2}$' or (a->>'parcelas')::int < 1 then
        raise exception 'Parcelas precisa ser um número de 1 a 99.';
      end if;
      if coalesce(a->>'data', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'Data da compra inválida.'; end if;
      if coalesce(a->>'cat', '') = '' then raise exception 'Escolha uma categoria.'; end if;
      if coalesce(a->>'id', '') = '' then
        if coalesce(a->>'uid', '') <> '' and exists (select 1 from compras_cartao where uid = left(a->>'uid', 64)) then
          return jsonb_build_object('ok', true, 'dados', dados_());  -- reenvio da mesma compra
        end if;
        insert into compras_cartao (uid, cartao_id, mes, data, descricao, categoria, subcategoria, tipo, valor, parcelas, quem)
        values (nullif(left(a->>'uid', 64), ''), (a->>'cartao')::bigint, (a->>'mes' || '-01')::date, (a->>'data')::date,
                left(coalesce(a->>'desc', ''), 200), left(a->>'cat', 60), left(coalesce(a->>'sub', ''), 100),
                left(coalesce(a->>'tipo', ''), 30), round((a->>'valor')::numeric, 2), (a->>'parcelas')::int, usuario);
      else
        update compras_cartao set cartao_id = (a->>'cartao')::bigint, mes = (a->>'mes' || '-01')::date,
               data = (a->>'data')::date, descricao = left(coalesce(a->>'desc', ''), 200),
               categoria = left(a->>'cat', 60), subcategoria = left(coalesce(a->>'sub', ''), 100),
               tipo = left(coalesce(a->>'tipo', ''), 30), valor = round((a->>'valor')::numeric, 2),
               parcelas = (a->>'parcelas')::int, atualizado_em = now()
         where id = (a->>'id')::bigint;
        if not found then raise exception 'Essa compra não existe mais. Atualize e tente de novo.'; end if;
      end if;
    elsif acao = 'compra_excluir' then
      perform apagar_compra_((a->>'id')::bigint);
    elsif acao = 'recorrente_salvar' then
      if trim(coalesce(a->>'desc', '')) = '' then raise exception 'Informe a descrição do gasto fixo.'; end if;
      if coalesce(a->>'cat', '') = '' then raise exception 'Escolha uma categoria.'; end if;
      if not (coalesce((a->>'valor')::numeric, 0) > 0) or (a->>'valor')::numeric >= 10000000 then raise exception 'Valor inválido.'; end if;
      if coalesce(a->>'dia', '') !~ '^[0-9]{1,2}$' or (a->>'dia')::int < 1 or (a->>'dia')::int > 31 then raise exception 'Dia precisa ser de 1 a 31.'; end if;
      if coalesce(a->>'id', '') = '' then
        insert into recorrentes (descricao, categoria, subcategoria, tipo, valor, dia, quem, inicio)
        values (left(trim(a->>'desc'), 200), left(a->>'cat', 60), left(coalesce(a->>'sub', ''), 100),
                left(coalesce(a->>'tipo', ''), 30), round((a->>'valor')::numeric, 2), (a->>'dia')::int, usuario,
                case when coalesce(a->>'inicio', '') ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then (a->>'inicio' || '-01')::date else date_trunc('month', now() at time zone 'America/Manaus')::date end);
      else
        update recorrentes set descricao = left(trim(a->>'desc'), 200), categoria = left(a->>'cat', 60),
               subcategoria = left(coalesce(a->>'sub', ''), 100), tipo = left(coalesce(a->>'tipo', ''), 30),
               valor = round((a->>'valor')::numeric, 2), dia = (a->>'dia')::int,
               ativo = coalesce((a->>'ativo')::boolean, true), atualizado_em = now()
         where id = (a->>'id')::bigint;
        if not found then raise exception 'Esse gasto fixo não existe mais. Atualize e tente de novo.'; end if;
      end if;
      perform gerar_fixos_(coalesce(nullif(a->>'inicio', ''), to_char(now() at time zone 'America/Manaus', 'YYYY-MM')));
      perform gerar_fixos_(to_char(now() at time zone 'America/Manaus', 'YYYY-MM'));
      perform gerar_fixos_(to_char((now() at time zone 'America/Manaus') + interval '1 month', 'YYYY-MM'));
    elsif acao = 'recorrente_excluir' then
      delete from recorrentes where id = (a->>'id')::bigint;
    elsif acao = 'gerar_fixos' then
      perform gerar_fixos_(a->>'mes');
    elsif acao = 'saldo_salvar' then
      if coalesce(a->>'id', '') !~ '^[0-9]+$' then raise exception 'Conta desconhecida.'; end if;
      if a ? 'delta' then
        if coalesce(a->>'delta', '') = '' or (a->>'delta')::numeric >= 100000000 or (a->>'delta')::numeric <= -100000000 then
          raise exception 'Valor de ajuste inválido.';
        end if;
        update contas_saldo set saldo = round(coalesce(saldo, 0) + (a->>'delta')::numeric, 2), atualizado_em = now()
         where id = (a->>'id')::bigint;
      else
        if coalesce(a->>'saldo', '') = '' or (a->>'saldo')::numeric >= 100000000 or (a->>'saldo')::numeric <= -100000000 then
          raise exception 'Saldo inválido.';
        end if;
        update contas_saldo set saldo = round((a->>'saldo')::numeric, 2), atualizado_em = now()
         where id = (a->>'id')::bigint;
      end if;
      if not found then raise exception 'Essa conta não existe mais. Atualize e tente de novo.'; end if;
    elsif acao <> 'carregar' then
      raise exception 'Ação desconhecida.';
    end if;

    return jsonb_build_object('ok', true, 'dados', dados_());
  exception when others then
    if sqlerrm like 'AUTH:%' then
      return jsonb_build_object('ok', false, 'auth', true, 'erro', substr(sqlerrm, 6));
    end if;
    return jsonb_build_object('ok', false, 'erro', sqlerrm);
  end;
end $function$
;

-- Permissões: anonymous só executa api/api_contas, sem acesso direto a tabelas.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO anonymous;
GRANT EXECUTE ON FUNCTION public.api(text, text, jsonb) TO anonymous;
GRANT EXECUTE ON FUNCTION public.api_contas(text, text, jsonb) TO anonymous;
COMMIT;
