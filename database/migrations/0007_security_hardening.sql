-- Harden the public profile view and functions after the Supabase security audit.
-- Keep the public profile projection available without granting access to other
-- users' underlying rows. The helper returns only the approved public fields.
CREATE SCHEMA playspace_private;
REVOKE ALL ON SCHEMA playspace_private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA playspace_private TO authenticated;
CREATE FUNCTION playspace_private.public_profiles()
RETURNS TABLE (id uuid, username varchar, display_name varchar, avatar_url text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT u.id, u.username, u.display_name, u.avatar_url::text
  FROM public.users u WHERE u.deleted_at IS NULL;
$$;
REVOKE ALL ON FUNCTION playspace_private.public_profiles() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION playspace_private.public_profiles() TO authenticated;
CREATE OR REPLACE VIEW public.public_user_profiles
WITH (security_invoker = true) AS
  SELECT id, username::varchar(32) AS username, display_name::varchar(64) AS display_name, avatar_url
  FROM playspace_private.public_profiles();

ALTER FUNCTION public.canonical_pair_lock_key(uuid, uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION public.check_dm_two_participants(uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION public.check_room_host_integrity(uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION public.prevent_audit_log_mutation() SET search_path = pg_catalog, public;
ALTER FUNCTION public.prevent_dm_participants_mutation() SET search_path = pg_catalog, public;
ALTER FUNCTION public.set_updated_at() SET search_path = pg_catalog, public;
ALTER FUNCTION public.trg_fn_dm_two_participants() SET search_path = pg_catalog, public;
ALTER FUNCTION public.trg_fn_room_host_integrity() SET search_path = pg_catalog, public;
ALTER FUNCTION public.validate_direct_message_sender() SET search_path = pg_catalog, public;
ALTER FUNCTION public.validate_dm_deletion_participant() SET search_path = pg_catalog, public;
ALTER FUNCTION public.validate_moderation_report_targets() SET search_path = pg_catalog, public;

-- RLS helpers run with owner privileges to avoid recursive policies.
-- Restrict execution to authenticated sessions and remove anonymous RPC access.
REVOKE ALL ON FUNCTION public.is_active_room_member(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_game_session_participant(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_room_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_game_session_participant(uuid) TO authenticated;

DROP POLICY game_sessions_select_room_members ON public.game_sessions;
CREATE POLICY game_sessions_select_room_members ON public.game_sessions
  FOR SELECT TO authenticated
  USING (public.is_active_room_member(room_id));
