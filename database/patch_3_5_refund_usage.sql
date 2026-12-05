-- 3.5: service_role-only RPC to refund monthly usage on total AI failure
CREATE OR REPLACE FUNCTION public.refund_user_usage(
  target_user_id UUID
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_used INT;
BEGIN
  UPDATE public.user_usage
  SET capsules_used_this_month = GREATEST(0, capsules_used_this_month - 1)
  WHERE user_id = target_user_id
  RETURNING capsules_used_this_month INTO v_used;

  RETURN COALESCE(v_used, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.refund_user_usage(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_user_usage(UUID) TO service_role;
