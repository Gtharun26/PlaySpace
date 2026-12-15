-- PLAYSPACE Migration 0002: Core 22 Entities + Phase 1 Security & Operational Tables
-- Requires Supabase auth.users(id) as authentication identity root.

-- 1. users (canonical per-user lock row for status, account lifecycle & revocation state)
CREATE TABLE public.users (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
  username varchar(32) NOT NULL,
  display_name varchar(64) NOT NULL,
  avatar_url text,
  status varchar(16) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'banned')),
  suspended_until timestamptz,
  tokens_valid_after timestamptz,
  revocation_in_progress boolean NOT NULL DEFAULT false,
  revocation_operation_id uuid,
  revocation_stage varchar(24)
    CHECK (
      revocation_stage IS NULL
      OR revocation_stage IN ('pending_ws', 'pending_supabase', 'supabase_revoked', 'completed')
    ),
  worker_id varchar(128),
  lease_fencing_token bigint NOT NULL DEFAULT 0,
  lease_expires_at timestamptz,
  revocation_started_at timestamptz,
  revocation_attempts integer NOT NULL DEFAULT 0 CHECK (revocation_attempts >= 0),
  last_error text,
  last_attempt_at timestamptz,
  livekit_eviction_status varchar(48) NOT NULL DEFAULT 'not_applicable'
    CHECK (
      livekit_eviction_status IN (
        'not_applicable',
        'pending',
        'completed',
        'exhausted_manual_intervention_required'
      )
    ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

-- 2. user_preferences (1:1 with users)
CREATE TABLE public.user_preferences (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE RESTRICT,
  notify_friend_requests boolean NOT NULL DEFAULT true,
  notify_room_invites boolean NOT NULL DEFAULT true,
  notify_direct_messages boolean NOT NULL DEFAULT true,
  privacy_allow_dm_from varchar(16) NOT NULL DEFAULT 'friends'
    CHECK (privacy_allow_dm_from IN ('everyone', 'friends', 'none')),
  audio_input_muted_default boolean NOT NULL DEFAULT false,
  ui_theme varchar(16) NOT NULL DEFAULT 'system',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3. roles
CREATE TABLE public.roles (
  id smallint PRIMARY KEY,
  name varchar(32) NOT NULL UNIQUE,
  description text
);

-- 4. user_roles
CREATE TABLE public.user_roles (
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  role_id smallint NOT NULL REFERENCES public.roles(id) ON DELETE RESTRICT,
  assigned_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role_id)
);

-- 5. friend_requests
CREATE TABLE public.friend_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  receiver_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  status varchar(16) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'rejected', 'cancelled', 'withdrawn')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  CHECK (sender_id <> receiver_id)
);

-- 6. friendships (canonical 1 row per pair)
CREATE TABLE public.friendships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_low_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  user_high_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_low_id, user_high_id),
  CHECK (user_low_id < user_high_id)
);

-- 7. user_blocks
CREATE TABLE public.user_blocks (
  blocker_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  blocked_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  reason varchar(255),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

-- 8. rooms
CREATE TABLE public.rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(64) NOT NULL,
  host_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  visibility varchar(16) NOT NULL DEFAULT 'public'
    CHECK (visibility IN ('public', 'friends', 'private')),
  max_participants smallint NOT NULL DEFAULT 20
    CHECK (max_participants BETWEEN 2 AND 20),
  status varchar(16) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  deleted_at timestamptz
);

-- 9. room_members
CREATE TABLE public.room_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  role varchar(16) NOT NULL DEFAULT 'member'
    CHECK (role IN ('host', 'member')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  left_at timestamptz
);

-- 10. room_invitations
CREATE TABLE public.room_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE RESTRICT,
  inviter_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  invitee_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  status varchar(16) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'declined', 'expired')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (inviter_id <> invitee_id)
);

-- 11. messages (room chat messages)
CREATE TABLE public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE RESTRICT,
  sender_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

-- 12. notifications
CREATE TABLE public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  type varchar(32) NOT NULL,
  payload jsonb NOT NULL,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);

-- 13. dm_conversations (canonical 1:1 DM pair)
CREATE TABLE public.dm_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_low_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  participant_high_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_message_at timestamptz,
  UNIQUE (participant_low_id, participant_high_id),
  CHECK (participant_low_id < participant_high_id)
);

-- 14. dm_conversation_participants
CREATE TABLE public.dm_conversation_participants (
  conversation_id uuid NOT NULL REFERENCES public.dm_conversations(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  last_read_at timestamptz,
  is_archived boolean NOT NULL DEFAULT false,
  is_muted boolean NOT NULL DEFAULT false,
  PRIMARY KEY (conversation_id, user_id)
);

-- 15. direct_messages
CREATE TABLE public.direct_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.dm_conversations(id) ON DELETE RESTRICT,
  sender_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_for_everyone_at timestamptz,
  deleted_for_everyone_by uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  CHECK (deleted_for_everyone_by IS NULL OR deleted_for_everyone_by = sender_id)
);

-- 16. dm_message_deletions (Delete for me)
CREATE TABLE public.dm_message_deletions (
  message_id uuid NOT NULL REFERENCES public.direct_messages(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  deleted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);

-- 17. games
CREATE TABLE public.games (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug varchar(32) NOT NULL UNIQUE,
  name varchar(64) NOT NULL,
  is_enabled boolean NOT NULL DEFAULT true,
  min_players smallint NOT NULL,
  max_players smallint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (min_players >= 1 AND max_players >= min_players)
);

-- 18. game_sessions
CREATE TABLE public.game_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE RESTRICT,
  game_id uuid NOT NULL REFERENCES public.games(id) ON DELETE RESTRICT,
  status varchar(16) NOT NULL
    CHECK (status IN ('in_progress', 'completed', 'aborted')),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);

-- 19. game_scores
CREATE TABLE public.game_scores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.game_sessions(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  score integer NOT NULL,
  rank smallint,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, user_id)
);

-- 20. moderation_reports (4 mutually exclusive target shapes)
CREATE TABLE public.moderation_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  reported_user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  room_id uuid REFERENCES public.rooms(id) ON DELETE RESTRICT,
  message_id uuid REFERENCES public.messages(id) ON DELETE RESTRICT,
  direct_message_id uuid REFERENCES public.direct_messages(id) ON DELETE RESTRICT,
  reason varchar(64) NOT NULL,
  details text,
  status varchar(16) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_review', 'resolved', 'dismissed')),
  reviewed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  CHECK (
    (reported_user_id IS NOT NULL AND room_id IS NULL AND message_id IS NULL AND direct_message_id IS NULL)
    OR (room_id IS NOT NULL AND message_id IS NULL AND direct_message_id IS NULL)
    OR (room_id IS NOT NULL AND message_id IS NOT NULL AND direct_message_id IS NULL)
    OR (direct_message_id IS NOT NULL AND room_id IS NULL AND message_id IS NULL)
  )
);

-- 21. suspicious_activity_flags
CREATE TABLE public.suspicious_activity_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  flag_type varchar(32) NOT NULL,
  metadata jsonb NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'reviewed', 'dismissed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 22. audit_logs (backend-only & append-only)
CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  actor_role varchar(32) NOT NULL,
  action_type varchar(64) NOT NULL,
  target_type varchar(32) NOT NULL,
  target_id uuid,
  reason text,
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Phase 1 Security & Operational Support Tables (documented [Open Technical Detail] resolutions)

-- 23. Durable cooperative session bindings & revocation tombstones (fallback when JWT session_id absent)
CREATE TABLE public.auth_session_bindings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  client_session_id varchar(128) NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'revoked')),
  bound_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  expires_at timestamptz NOT NULL,
  UNIQUE (user_id, client_session_id)
);

-- 24. Per-game session participant ledger (auditability for game_scores)
CREATE TABLE public.game_session_participants (
  session_id uuid NOT NULL REFERENCES public.game_sessions(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, user_id)
);

-- 25. Durable API idempotency key ledger
CREATE TABLE public.api_idempotency_keys (
  scope varchar(64) NOT NULL,
  actor_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  idempotency_key varchar(128) NOT NULL,
  request_hash varchar(64) NOT NULL,
  response_status integer NOT NULL,
  response_body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (scope, actor_id, idempotency_key)
);

-- 26. Critical platform settings (Super Admin only)
CREATE TABLE public.platform_settings (
  key varchar(64) PRIMARY KEY,
  value jsonb NOT NULL,
  description text,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
