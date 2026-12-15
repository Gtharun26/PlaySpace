-- PLAYSPACE Migration 0004: Triggers, Integrity Constraints & Lock Helpers

-- Updated-at triggers
CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_user_preferences_updated_at
  BEFORE UPDATE ON public.user_preferences
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_friend_requests_updated_at
  BEFORE UPDATE ON public.friend_requests
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_games_updated_at
  BEFORE UPDATE ON public.games
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_platform_settings_updated_at
  BEFORE UPDATE ON public.platform_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Deterministic 64-bit canonical advisory lock key for bidirectional block/DM serialization
CREATE OR REPLACE FUNCTION public.canonical_pair_lock_key(user_a uuid, user_b uuid)
RETURNS bigint
LANGUAGE sql
IMMUTABLE
STRICT
AS $$
  SELECT hashtextextended(
    'dm_block:' || LEAST(user_a, user_b)::text || ':' || GREATEST(user_a, user_b)::text,
    0
  );
$$;

-- Room host-integrity deferred constraint trigger helper
CREATE OR REPLACE FUNCTION public.check_room_host_integrity(target_room_id uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_status varchar(16);
  v_host_id uuid;
  v_host_count integer;
  v_active_host_user_id uuid;
BEGIN
  IF target_room_id IS NULL THEN
    RETURN;
  END IF;

  SELECT status, host_id
  INTO v_status, v_host_id
  FROM public.rooms
  WHERE id = target_room_id;

  IF NOT FOUND OR v_status <> 'active' THEN
    RETURN;
  END IF;

  SELECT count(*), min(user_id::text)::uuid
  INTO v_host_count, v_active_host_user_id
  FROM public.room_members
  WHERE room_id = target_room_id
    AND role = 'host'
    AND left_at IS NULL;

  IF v_host_count <> 1 OR v_active_host_user_id IS DISTINCT FROM v_host_id THEN
    RAISE EXCEPTION
      'Room % host integrity violation: active room requires exactly 1 active host matching rooms.host_id',
      target_room_id
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_fn_room_host_integrity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'rooms' THEN
    PERFORM public.check_room_host_integrity(NEW.id);
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    PERFORM public.check_room_host_integrity(OLD.room_id);
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.room_id IS DISTINCT FROM NEW.room_id THEN
    PERFORM public.check_room_host_integrity(OLD.room_id);
  END IF;

  PERFORM public.check_room_host_integrity(NEW.room_id);
  RETURN NEW;
END;
$$;

CREATE CONSTRAINT TRIGGER trg_rooms_host_integrity
  AFTER INSERT OR UPDATE ON public.rooms
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_room_host_integrity();

CREATE CONSTRAINT TRIGGER trg_room_members_host_integrity
  AFTER INSERT OR UPDATE OR DELETE ON public.room_members
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_room_host_integrity();

-- Prevent mutating canonical participant pair on dm_conversations
CREATE OR REPLACE FUNCTION public.prevent_dm_participants_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.participant_low_id IS DISTINCT FROM OLD.participant_low_id
     OR NEW.participant_high_id IS DISTINCT FROM OLD.participant_high_id THEN
    RAISE EXCEPTION 'dm_conversations canonical participants cannot be modified after creation'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_dm_conversations_immutable_pair
  BEFORE UPDATE ON public.dm_conversations
  FOR EACH ROW EXECUTE FUNCTION public.prevent_dm_participants_mutation();

-- Deferred 2-participant invariant for dm_conversations & dm_conversation_participants
CREATE OR REPLACE FUNCTION public.check_dm_two_participants(target_conversation_id uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_low uuid;
  v_high uuid;
  v_total_count integer;
  v_valid_count integer;
BEGIN
  IF target_conversation_id IS NULL THEN
    RETURN;
  END IF;

  SELECT participant_low_id, participant_high_id
  INTO v_low, v_high
  FROM public.dm_conversations
  WHERE id = target_conversation_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT
    count(*),
    count(*) FILTER (WHERE user_id = v_low OR user_id = v_high)
  INTO v_total_count, v_valid_count
  FROM public.dm_conversation_participants
  WHERE conversation_id = target_conversation_id;

  IF v_total_count <> 2 OR v_valid_count <> 2 THEN
    RAISE EXCEPTION
      'DM conversation % must have exactly 2 participant rows matching canonical pair',
      target_conversation_id
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_fn_dm_two_participants()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'dm_conversations' THEN
    PERFORM public.check_dm_two_participants(NEW.id);
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    PERFORM public.check_dm_two_participants(OLD.conversation_id);
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.conversation_id IS DISTINCT FROM NEW.conversation_id THEN
    PERFORM public.check_dm_two_participants(OLD.conversation_id);
  END IF;

  PERFORM public.check_dm_two_participants(NEW.conversation_id);
  RETURN NEW;
END;
$$;

CREATE CONSTRAINT TRIGGER trg_dm_conversations_two_participants
  AFTER INSERT OR UPDATE ON public.dm_conversations
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_dm_two_participants();

CREATE CONSTRAINT TRIGGER trg_dm_participants_two_participants
  AFTER INSERT OR UPDATE OR DELETE ON public.dm_conversation_participants
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_dm_two_participants();

-- Sender membership validation for direct_messages (INSERT & UPDATE)
CREATE OR REPLACE FUNCTION public.validate_direct_message_sender()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_low uuid;
  v_high uuid;
BEGIN
  SELECT participant_low_id, participant_high_id
  INTO v_low, v_high
  FROM public.dm_conversations
  WHERE id = NEW.conversation_id;

  IF NOT FOUND OR (NEW.sender_id <> v_low AND NEW.sender_id <> v_high) THEN
    RAISE EXCEPTION
      'sender_id % is not a canonical participant of dm_conversation %',
      NEW.sender_id,
      NEW.conversation_id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_direct_messages_sender_membership
  BEFORE INSERT OR UPDATE ON public.direct_messages
  FOR EACH ROW EXECUTE FUNCTION public.validate_direct_message_sender();

-- Participant validation for dm_message_deletions (Delete for me)
CREATE OR REPLACE FUNCTION public.validate_dm_deletion_participant()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_low uuid;
  v_high uuid;
BEGIN
  SELECT c.participant_low_id, c.participant_high_id
  INTO v_low, v_high
  FROM public.direct_messages dm
  JOIN public.dm_conversations c ON c.id = dm.conversation_id
  WHERE dm.id = NEW.message_id;

  IF NOT FOUND OR (NEW.user_id <> v_low AND NEW.user_id <> v_high) THEN
    RAISE EXCEPTION
      'user_id % is not a participant of message % conversation',
      NEW.user_id,
      NEW.message_id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_dm_message_deletions_participant
  BEFORE INSERT OR UPDATE ON public.dm_message_deletions
  FOR EACH ROW EXECUTE FUNCTION public.validate_dm_deletion_participant();

-- Cross-table validation for moderation_reports
CREATE OR REPLACE FUNCTION public.validate_moderation_report_targets()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_msg_room_id uuid;
  v_msg_sender_id uuid;
  v_dm_sender_id uuid;
BEGIN
  IF NEW.message_id IS NOT NULL THEN
    SELECT room_id, sender_id
    INTO v_msg_room_id, v_msg_sender_id
    FROM public.messages
    WHERE id = NEW.message_id;

    IF NOT FOUND OR v_msg_room_id IS DISTINCT FROM NEW.room_id THEN
      RAISE EXCEPTION 'moderation_reports message_id % does not belong to room_id %',
        NEW.message_id, NEW.room_id
        USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.reported_user_id IS NOT NULL AND NEW.reported_user_id IS DISTINCT FROM v_msg_sender_id THEN
      RAISE EXCEPTION 'moderation_reports reported_user_id must match message sender_id'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.direct_message_id IS NOT NULL THEN
    SELECT sender_id
    INTO v_dm_sender_id
    FROM public.direct_messages
    WHERE id = NEW.direct_message_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'moderation_reports direct_message_id % not found', NEW.direct_message_id
        USING ERRCODE = 'foreign_key_violation';
    END IF;

    IF NEW.reported_user_id IS NOT NULL AND NEW.reported_user_id IS DISTINCT FROM v_dm_sender_id THEN
      RAISE EXCEPTION 'moderation_reports reported_user_id must match direct_message sender_id'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_moderation_reports_target_integrity
  BEFORE INSERT OR UPDATE ON public.moderation_reports
  FOR EACH ROW EXECUTE FUNCTION public.validate_moderation_report_targets();

-- Defense-in-depth append-only trigger for audit_logs
CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only; UPDATE and DELETE are prohibited'
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER trg_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_log_mutation();

-- SECURITY DEFINER RLS membership helpers bound to auth.uid() to prevent recursive RLS
CREATE OR REPLACE FUNCTION public.is_active_room_member(target_room_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.room_members
    WHERE room_id = target_room_id
      AND user_id = auth.uid()
      AND left_at IS NULL
  );
$$;

CREATE OR REPLACE FUNCTION public.is_game_session_participant(target_session_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.game_session_participants
    WHERE session_id = target_session_id
      AND user_id = auth.uid()
  );
$$;
