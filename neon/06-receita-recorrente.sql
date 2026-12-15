-- Recorrente pode ser receita (ex.: recarga do VA todo dia 7).
ALTER TABLE public.recorrentes ADD COLUMN IF NOT EXISTS natureza text NOT NULL DEFAULT 'gasto'
  CHECK (natureza IN ('gasto','receita'));

CREATE OR REPLACE FUNCTION public.gerar_fixos_(p_mes text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE primeiro date; ultimo integer;
BEGIN
  IF coalesce(p_mes, '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN RETURN; END IF;
  primeiro := (p_mes || '-01')::date;
  IF primeiro > (date_trunc('month', now() at time zone 'America/Manaus') + interval '12 months')::date THEN RETURN; END IF;
  ultimo := extract(day FROM (primeiro + interval '1 month - 1 day'))::integer;
  INSERT INTO lancamentos (uid, data, descricao, categoria, subcategoria, tipo, valor, quem, natureza, recorrente_id)
  SELECT 'fixo:' || r.id || ':' || p_mes,
         primeiro + (least(r.dia, ultimo) - 1),
         r.descricao, r.categoria, r.subcategoria, r.tipo, r.valor, r.quem, r.natureza, r.id
    FROM recorrentes r
   WHERE r.ativo AND r.inicio <= primeiro AND r.cartao_id IS NULL
  ON CONFLICT (uid) DO NOTHING;
  INSERT INTO compras_cartao (uid, cartao_id, mes, data, descricao, categoria, subcategoria, tipo, valor, parcelas, quem)
  SELECT 'fixo:' || r.id || ':' || p_mes, r.cartao_id, primeiro,
         primeiro + (least(r.dia, ultimo) - 1),
         r.descricao, r.categoria, r.subcategoria, r.tipo, r.valor, 1, r.quem
    FROM recorrentes r
   WHERE r.ativo AND r.inicio <= primeiro AND r.cartao_id IS NOT NULL
  ON CONFLICT (uid) DO NOTHING;
END $fn$;
