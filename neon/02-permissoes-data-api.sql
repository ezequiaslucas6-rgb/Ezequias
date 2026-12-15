-- Neon Data API: o navegador só pode chamar as duas funções RPC do app.
-- As funções são SECURITY DEFINER e exigem PIN/token de sessão internamente.
-- Nenhuma tabela é exposta diretamente ao papel anonymous.
BEGIN;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO anonymous;
GRANT EXECUTE ON FUNCTION public.api(text, text, jsonb) TO anonymous;
GRANT EXECUTE ON FUNCTION public.api_contas(text, text, jsonb) TO anonymous;
COMMIT;
