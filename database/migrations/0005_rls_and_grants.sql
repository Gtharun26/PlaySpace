-- PLAYSPACE Migration 0005: Row Level Security (RLS), Views & Privilege Grants

-- Restricted public profile view exposing only non-sensitive fields
CREATE OR REPLACE VIEW public.public_user_profiles AS
SELECT
  id,
  username,
  display_name,
  avatar_url
FROM public.users
WHERE deleted_at IS NULL;

-- Enable RLS across all application tables
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friend_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friendships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dm_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dm_conversation_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.direct_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dm_message_deletions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.games ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_scores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.moderation_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suspicious_activity_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_session_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_session_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.api_idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;

-- Baseline client privilege revocation (default-deny for anon & authenticated)
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;

-- Public safe profile view (authenticated users only)
GRANT SELECT ON public.public_user_profiles TO authenticated;

-- 1. users (own row SELECT restricted strictly to non-sensitive profile columns;
--    status, suspended_until, deleted_at, and revocation metadata are backend-only)
GRANT SELECT (id, username, display_name, avatar_url, created_at, updated_at) ON public.users TO authenticated;
CREATE POLICY users_select_own ON public.users
  FOR SELECT TO authenticated
  USING (id = auth.uid());

-- 2. user_preferences (own row SELECT/UPDATE)
GRANT SELECT, UPDATE ON public.user_preferences TO authenticated;
CREATE POLICY user_preferences_select_own ON public.user_preferences
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY user_preferences_update_own ON public.user_preferences
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- 3. roles & 4. user_roles (read-only; no client writes)
GRANT SELECT ON public.roles, public.user_roles TO authenticated;
CREATE POLICY roles_read_authenticated ON public.roles
  FOR SELECT TO authenticated
  USING (true);
CREATE POLICY user_roles_select_own ON public.user_roles
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

-- 5. friend_requests
GRANT SELECT ON public.friend_requests TO authenticated;
CREATE POLICY friend_requests_select_parties ON public.friend_requests
  FOR SELECT TO authenticated
  USING (sender_id = auth.uid() OR receiver_id = auth.uid());

-- 6. friendships
GRANT SELECT ON public.friendships TO authenticated;
CREATE POLICY friendships_select_parties ON public.friendships
  FOR SELECT TO authenticated
  USING (user_low_id = auth.uid() OR user_high_id = auth.uid());

-- 7. user_blocks (visible only to blocker_id)
GRANT SELECT ON public.user_blocks TO authenticated;
CREATE POLICY user_blocks_select_blocker ON public.user_blocks
  FOR SELECT TO authenticated
  USING (blocker_id = auth.uid());

-- 8. rooms & 9. room_members & 10. room_invitations & 11. messages
GRANT SELECT ON public.rooms, public.room_members, public.room_invitations, public.messages TO authenticated;
CREATE POLICY rooms_select_visible ON public.rooms
  FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND (
      (status = 'active' AND visibility = 'public')
      OR EXISTS (
        SELECT 1 FROM public.room_members rm
        WHERE rm.room_id = rooms.id AND rm.user_id = auth.uid() AND rm.left_at IS NULL
      )
      OR EXISTS (
        SELECT 1 FROM public.room_invitations ri
        WHERE ri.room_id = rooms.id AND ri.invitee_id = auth.uid() AND ri.status = 'pending'
      )
    )
  );

CREATE POLICY room_members_select_active_room_member ON public.room_members
  FOR SELECT TO authenticated
  USING (public.is_active_room_member(room_id));

CREATE POLICY room_invitations_select_parties ON public.room_invitations
  FOR SELECT TO authenticated
  USING (inviter_id = auth.uid() OR invitee_id = auth.uid());

CREATE POLICY messages_select_active_room_member ON public.messages
  FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND public.is_active_room_member(room_id)
  );

-- 12. notifications (UPDATE restricted strictly to read-state columns)
GRANT SELECT ON public.notifications TO authenticated;
GRANT UPDATE (is_read, read_at) ON public.notifications TO authenticated;
CREATE POLICY notifications_select_own ON public.notifications
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY notifications_update_own ON public.notifications
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- 13. dm_conversations & 14. dm_conversation_participants & 16. dm_message_deletions
-- Note: 15. direct_messages has ZERO client grants/policies (RLS cannot mask columns on deleted_for_everyone_at).
-- UPDATE on dm_conversation_participants is restricted strictly to per-user preference columns.
GRANT SELECT ON public.dm_conversations, public.dm_message_deletions TO authenticated;
GRANT SELECT ON public.dm_conversation_participants TO authenticated;
GRANT UPDATE (last_read_at, is_archived, is_muted) ON public.dm_conversation_participants TO authenticated;

CREATE POLICY dm_conversations_select_participants ON public.dm_conversations
  FOR SELECT TO authenticated
  USING (participant_low_id = auth.uid() OR participant_high_id = auth.uid());

CREATE POLICY dm_participants_select_own ON public.dm_conversation_participants
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY dm_participants_update_own ON public.dm_conversation_participants
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY dm_message_deletions_select_own ON public.dm_message_deletions
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

-- 17. games & 18. game_sessions & 19. game_scores & 24. game_session_participants
GRANT SELECT ON public.games, public.game_sessions, public.game_scores, public.game_session_participants TO authenticated;
CREATE POLICY games_read_authenticated ON public.games
  FOR SELECT TO authenticated
  USING (true);
CREATE POLICY game_sessions_select_room_members ON public.game_sessions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.room_members rm
      WHERE rm.room_id = game_sessions.room_id AND rm.user_id = auth.uid()
    )
  );
CREATE POLICY game_session_participants_select_own_or_session ON public.game_session_participants
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_game_session_participant(session_id)
  );
CREATE POLICY game_scores_select_session_participants ON public.game_scores
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_game_session_participant(session_id)
  );

-- 20. moderation_reports (reporter can read own reports)
GRANT SELECT ON public.moderation_reports TO authenticated;
CREATE POLICY moderation_reports_select_own ON public.moderation_reports
  FOR SELECT TO authenticated
  USING (reporter_id = auth.uid());

-- 15. direct_messages, 21. suspicious_activity_flags, 22. audit_logs,
-- 23. auth_session_bindings, 25. api_idempotency_keys, 26. platform_settings:
-- ZERO anon/authenticated privileges and ZERO permissive client RLS policies.

-- Explicit append-only revocations for audit_logs (plus trg_audit_logs_append_only)
REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM PUBLIC, anon, authenticated;
