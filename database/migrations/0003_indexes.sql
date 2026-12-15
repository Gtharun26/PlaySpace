-- PLAYSPACE Migration 0003: Indexes & Uniqueness Constraints

-- users
CREATE INDEX idx_users_status ON public.users (status);
CREATE UNIQUE INDEX idx_users_username_lower ON public.users (lower(username));
CREATE INDEX idx_users_revocation_recovery
  ON public.users (revocation_in_progress, lease_expires_at)
  WHERE revocation_in_progress = true;

-- user_roles
CREATE INDEX idx_user_roles_user_id ON public.user_roles (user_id);

-- friend_requests
CREATE UNIQUE INDEX idx_friend_requests_unique_pending_pair
  ON public.friend_requests (
    LEAST(sender_id, receiver_id),
    GREATEST(sender_id, receiver_id)
  )
  WHERE status = 'pending';
CREATE INDEX idx_friend_requests_receiver_status ON public.friend_requests (receiver_id, status);
CREATE INDEX idx_friend_requests_sender_status ON public.friend_requests (sender_id, status);

-- friendships
CREATE INDEX idx_friendships_user_low ON public.friendships (user_low_id);
CREATE INDEX idx_friendships_user_high ON public.friendships (user_high_id);

-- user_blocks
CREATE INDEX idx_user_blocks_blocked_id ON public.user_blocks (blocked_id);

-- rooms & room_members
CREATE INDEX idx_rooms_status_visibility_created
  ON public.rooms (status, visibility, created_at DESC);
CREATE UNIQUE INDEX idx_room_members_active_membership
  ON public.room_members (room_id, user_id)
  WHERE left_at IS NULL;
CREATE UNIQUE INDEX idx_room_members_single_active_host
  ON public.room_members (room_id)
  WHERE role = 'host' AND left_at IS NULL;
CREATE INDEX idx_room_members_room_left ON public.room_members (room_id, left_at);
CREATE INDEX idx_room_members_user_left ON public.room_members (user_id, left_at);

-- room_invitations
CREATE INDEX idx_room_invitations_invitee_status_exp
  ON public.room_invitations (invitee_id, status, expires_at);

-- messages (includes id DESC tie-breaker for composite cursor pagination)
CREATE INDEX idx_messages_room_created
  ON public.messages (room_id, created_at DESC, id DESC);

-- notifications
CREATE INDEX idx_notifications_user_read_created
  ON public.notifications (user_id, is_read, created_at DESC);

-- dm_conversations & participants
CREATE INDEX idx_dm_conversations_low_last_msg
  ON public.dm_conversations (participant_low_id, last_message_at DESC);
CREATE INDEX idx_dm_conversations_high_last_msg
  ON public.dm_conversations (participant_high_id, last_message_at DESC);
CREATE INDEX idx_dm_participants_user_archived
  ON public.dm_conversation_participants (user_id, is_archived);

-- direct_messages (includes id DESC tie-breaker for composite cursor pagination)
CREATE INDEX idx_dm_conv_created
  ON public.direct_messages (conversation_id, created_at DESC, id DESC);

-- dm_message_deletions
CREATE INDEX idx_dm_deletions_user_msg
  ON public.dm_message_deletions (user_id, message_id);

-- game_sessions & game_scores
CREATE INDEX idx_game_sessions_room_started
  ON public.game_sessions (room_id, started_at DESC);
CREATE UNIQUE INDEX idx_game_sessions_one_active_per_room
  ON public.game_sessions (room_id)
  WHERE status = 'in_progress';
CREATE INDEX idx_game_scores_user_recorded
  ON public.game_scores (user_id, recorded_at DESC);

-- moderation_reports & flags
CREATE INDEX idx_moderation_reports_status_created
  ON public.moderation_reports (status, created_at ASC);
CREATE INDEX idx_suspicious_flags_status_created
  ON public.suspicious_activity_flags (status, created_at DESC);

-- audit_logs
CREATE INDEX idx_audit_logs_created ON public.audit_logs (created_at DESC);
CREATE INDEX idx_audit_logs_actor_created ON public.audit_logs (actor_id, created_at DESC);
CREATE INDEX idx_audit_logs_target_created ON public.audit_logs (target_id, created_at DESC);

-- auth_session_bindings & idempotency
CREATE INDEX idx_auth_session_bindings_user_status
  ON public.auth_session_bindings (user_id, status, expires_at);
CREATE INDEX idx_api_idempotency_expires
  ON public.api_idempotency_keys (expires_at);
