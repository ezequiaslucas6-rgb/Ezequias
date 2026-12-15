-- dados_ passa uid da compra para o app não contar fixo futuro no limite
CREATE OR REPLACE FUNCTION public.dados_()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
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
    'url', ''
  )
$fn$;

