-- ============================================
-- 3.6 Security Patch: Explicit Table Grants & RPC Hardening
-- Idempotent, safe to run on existing production database.
-- ============================================

-- 1. Harden SECURITY DEFINER RPC search_path and restrict execution to service_role only
ALTER FUNCTION public.check_and_increment_usage(UUID, INT) SET search_path = public;
REVOKE ALL ON FUNCTION public.check_and_increment_usage(UUID, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_increment_usage(UUID, INT) TO service_role;

ALTER FUNCTION public.increment_provider_daily(TEXT, DATE) SET search_path = public;
REVOKE ALL ON FUNCTION public.increment_provider_daily(TEXT, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_provider_daily(TEXT, DATE) TO service_role;

-- 2. Explicit Table Grants (matching existing RLS policies; never grant to anon)
GRANT USAGE ON SCHEMA public TO authenticated, service_role;

REVOKE ALL ON TABLE public.capsules FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.capsules TO authenticated;
GRANT ALL ON TABLE public.capsules TO service_role;

REVOKE ALL ON TABLE public.user_usage FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.user_usage TO authenticated;
GRANT ALL ON TABLE public.user_usage TO service_role;

REVOKE ALL ON TABLE public.user_feedback FROM PUBLIC, anon, authenticated;
GRANT INSERT ON TABLE public.user_feedback TO authenticated;
GRANT ALL ON TABLE public.user_feedback TO service_role;

REVOKE ALL ON TABLE public.provider_daily_usage FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.provider_daily_usage TO service_role;

-- ============================================
-- VERIFICATION SQL (run after applying):
-- SELECT
--   has_function_privilege('anon', 'public.check_and_increment_usage(uuid, int)', 'EXECUTE') AS anon_check,
--   has_function_privilege('authenticated', 'public.check_and_increment_usage(uuid, int)', 'EXECUTE') AS auth_check,
--   has_function_privilege('service_role', 'public.check_and_increment_usage(uuid, int)', 'EXECUTE') AS sr_check,
--   has_function_privilege('anon', 'public.increment_provider_daily(text, date)', 'EXECUTE') AS anon_daily,
--   has_function_privilege('authenticated', 'public.increment_provider_daily(text, date)', 'EXECUTE') AS auth_daily,
--   has_function_privilege('service_role', 'public.increment_provider_daily(text, date)', 'EXECUTE') AS sr_daily;
-- (Expected: false, false, true, false, false, true)
--
-- ROLLBACK SQL (if needed):
-- GRANT EXECUTE ON FUNCTION public.check_and_increment_usage(UUID, INT) TO PUBLIC, anon, authenticated;
-- GRANT EXECUTE ON FUNCTION public.increment_provider_daily(TEXT, DATE) TO PUBLIC, anon, authenticated;
-- ALTER FUNCTION public.check_and_increment_usage(UUID, INT) RESET search_path;
-- ALTER FUNCTION public.increment_provider_daily(TEXT, DATE) RESET search_path;
-- ============================================
