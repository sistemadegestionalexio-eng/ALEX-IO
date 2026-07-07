-- ====================================================================
-- MIGRATION: Restringir acceso a la función de diagnóstico check_rls
-- ====================================================================

REVOKE EXECUTE ON FUNCTION public.check_rls() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_rls() TO service_role;
