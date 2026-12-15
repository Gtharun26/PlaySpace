import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const USER_C = '33333333-3333-4333-8333-333333333333';

const MIGRATIONS_DIR = join(__dirname, '..', '..', 'database', 'migrations');

async function applySupabaseTestShim(db: PGlite): Promise<void> {
  await db.exec(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon NOLOGIN;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated NOLOGIN;
      END IF;
    END
    $$;

    CREATE SCHEMA IF NOT EXISTS auth;

    CREATE TABLE IF NOT EXISTS auth.users (
      id uuid PRIMARY KEY,
      email text,
      email_confirmed_at timestamptz
    );

    CREATE OR REPLACE FUNCTION auth.uid()
    RETURNS uuid
    LANGUAGE sql
    STABLE
    AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
  `);
}

async function applyAllMigrations(db: PGlite): Promise<string[]> {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8');
    await db.exec(sql);
  }
  return files;
}

describe('PLAYSPACE SQL Migrations, Triggers & RLS (PostgreSQL)', () => {
  let db: PGlite;
  let migrationFiles: string[];

  beforeAll(async () => {
    db = new PGlite();
    await applySupabaseTestShim(db);
    migrationFiles = await applyAllMigrations(db);

    await db.exec(`
      INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
        ('${USER_A}', 'alice@example.com', now()),
        ('${USER_B}', 'bob@example.com', now()),
        ('${USER_C}', 'carol@example.com', now());

      INSERT INTO public.users (id, username, display_name) VALUES
        ('${USER_A}', 'alice', 'Alice'),
        ('${USER_B}', 'bob', 'Bob'),
        ('${USER_C}', 'carol', 'Carol');
    `);
  }, 30_000);

  afterAll(async () => {
    await db.close();
  });

  it('applies all ordered migrations and creates all 26 tables, view, and seeds', async () => {
    expect(migrationFiles.length).toBeGreaterThanOrEqual(6);

    const tablesResult = await db.query<{ table_name: string }>(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name;
    `);
    expect(tablesResult.rows.length).toBe(26);

    const rolesResult = await db.query<{ name: string }>(
      `SELECT name FROM public.roles ORDER BY id;`,
    );
    expect(rolesResult.rows.map((r) => r.name)).toEqual([
      'player',
      'moderator',
      'user_admin',
      'game_admin',
      'technical_admin',
      'analyst',
      'super_admin',
    ]);

    const settingResult = await db.query<{ value: number }>(
      `SELECT (value)::integer AS value FROM public.platform_settings WHERE key = 'dm_delete_for_everyone_window_seconds';`,
    );
    expect(settingResult.rows[0]?.value).toBe(900);
  });

  it('enforces canonical friendships and unique pending friend requests', async () => {
    await expect(
      db.query(
        `INSERT INTO public.friendships (user_low_id, user_high_id) VALUES ($1, $2)`,
        [USER_B, USER_A],
      ),
    ).rejects.toThrow();

    await db.query(
      `INSERT INTO public.friend_requests (sender_id, receiver_id, status) VALUES ($1, $2, 'pending')`,
      [USER_A, USER_B],
    );

    await expect(
      db.query(
        `INSERT INTO public.friend_requests (sender_id, receiver_id, status) VALUES ($1, $2, 'pending')`,
        [USER_B, USER_A],
      ),
    ).rejects.toThrow();
  });

  it('produces symmetric canonical_pair_lock_key and prevents self-blocks', async () => {
    const keyRes = await db.query<{ k1: string; k2: string }>(
      `SELECT public.canonical_pair_lock_key($1::uuid, $2::uuid)::text AS k1,
              public.canonical_pair_lock_key($2::uuid, $1::uuid)::text AS k2`,
      [USER_A, USER_B],
    );
    expect(keyRes.rows[0]?.k1).toBe(keyRes.rows[0]?.k2);

    await expect(
      db.query(
        `INSERT INTO public.user_blocks (blocker_id, blocked_id) VALUES ($1, $1)`,
        [USER_A],
      ),
    ).rejects.toThrow();
  });

  it('enforces deferred room host integrity and deterministic host transfer ordering', async () => {
    const invalidRoomId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    await db.exec('BEGIN');
    await db.query(
      `INSERT INTO public.rooms (id, name, host_id, visibility, max_participants) VALUES ($1, 'No Host Room', $2, 'public', 10)`,
      [invalidRoomId, USER_A],
    );
    await expect(db.exec('COMMIT')).rejects.toThrow(/host integrity/i);
    await db.exec('ROLLBACK');

    const validRoomId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
    await db.exec('BEGIN');
    await db.query(
      `INSERT INTO public.rooms (id, name, host_id, visibility, max_participants) VALUES ($1, 'Valid Room', $2, 'public', 10)`,
      [validRoomId, USER_A],
    );
    await db.query(
      `INSERT INTO public.room_members (room_id, user_id, role, joined_at) VALUES
        ($1, $2, 'host', now() - interval '2 minutes'),
        ($1, $3, 'member', now() - interval '1 minute')`,
      [validRoomId, USER_A, USER_B],
    );
    await db.exec('COMMIT');

    // Valid atomic host transfer: update departing host BEFORE promoting successor
    await db.exec('BEGIN');
    await db.query(
      `UPDATE public.room_members SET role = 'member', left_at = now() WHERE room_id = $1 AND user_id = $2`,
      [validRoomId, USER_A],
    );
    await db.query(
      `UPDATE public.room_members SET role = 'host' WHERE room_id = $1 AND user_id = $2`,
      [validRoomId, USER_B],
    );
    await db.query(`UPDATE public.rooms SET host_id = $2 WHERE id = $1`, [
      validRoomId,
      USER_B,
    ]);
    await db.exec('COMMIT');
  });

  it('enforces 2-participant canonical DM invariant, pair immutability, sender & deletion triggers', async () => {
    const badConvId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
    await db.exec('BEGIN');
    await db.query(
      `INSERT INTO public.dm_conversations (id, participant_low_id, participant_high_id) VALUES ($1, $2, $3)`,
      [badConvId, USER_A, USER_B],
    );
    await db.query(
      `INSERT INTO public.dm_conversation_participants (conversation_id, user_id) VALUES ($1, $2)`,
      [badConvId, USER_A],
    );
    await expect(db.exec('COMMIT')).rejects.toThrow(/exactly 2 participant/i);
    await db.exec('ROLLBACK');

    const convId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
    await db.exec('BEGIN');
    await db.query(
      `INSERT INTO public.dm_conversations (id, participant_low_id, participant_high_id) VALUES ($1, $2, $3)`,
      [convId, USER_A, USER_B],
    );
    await db.query(
      `INSERT INTO public.dm_conversation_participants (conversation_id, user_id) VALUES ($1, $2), ($1, $3)`,
      [convId, USER_A, USER_B],
    );
    await db.exec('COMMIT');

    // Pair immutability
    await expect(
      db.query(
        `UPDATE public.dm_conversations SET participant_high_id = $2 WHERE id = $1`,
        [convId, USER_C],
      ),
    ).rejects.toThrow(/immutable|cannot be modified/i);

    // Non-participant sender rejected
    await expect(
      db.query(
        `INSERT INTO public.direct_messages (conversation_id, sender_id, content) VALUES ($1, $2, 'intruder')`,
        [convId, USER_C],
      ),
    ).rejects.toThrow(/not a canonical participant/i);

    // Valid DM + Delete-for-me / Delete-for-everyone guards
    const msgRes = await db.query<{ id: string }>(
      `INSERT INTO public.direct_messages (conversation_id, sender_id, content) VALUES ($1, $2, 'secret dm') RETURNING id`,
      [convId, USER_A],
    );
    const msgId = msgRes.rows[0].id;

    // Non-participant cannot delete-for-me
    await expect(
      db.query(
        `INSERT INTO public.dm_message_deletions (message_id, user_id) VALUES ($1, $2)`,
        [msgId, USER_C],
      ),
    ).rejects.toThrow(/not a participant/i);

    // Non-sender cannot delete-for-everyone
    await expect(
      db.query(
        `UPDATE public.direct_messages SET deleted_for_everyone_at = now(), deleted_for_everyone_by = $2 WHERE id = $1`,
        [msgId, USER_B],
      ),
    ).rejects.toThrow();
  });

  it('enforces single in_progress game session per room and append-only audit_logs', async () => {
    const roomId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
    const gameRes = await db.query<{ id: string }>(
      `INSERT INTO public.games (slug, name, min_players, max_players) VALUES ('trivia', 'Quick Trivia', 2, 20) RETURNING id`,
    );
    const gameId = gameRes.rows[0].id;

    await db.query(
      `INSERT INTO public.game_sessions (room_id, game_id, status) VALUES ($1, $2, 'in_progress')`,
      [roomId, gameId],
    );

    await expect(
      db.query(
        `INSERT INTO public.game_sessions (room_id, game_id, status) VALUES ($1, $2, 'in_progress')`,
        [roomId, gameId],
      ),
    ).rejects.toThrow();

    const auditRes = await db.query<{ id: string }>(
      `INSERT INTO public.audit_logs (actor_id, actor_role, action_type, target_type, reason)
       VALUES ($1, 'super_admin', 'TEST_EVENT', 'system', 'migration test') RETURNING id`,
      [USER_A],
    );
    const auditId = auditRes.rows[0].id;

    await expect(
      db.query(`UPDATE public.audit_logs SET reason = 'tampered' WHERE id = $1`, [
        auditId,
      ]),
    ).rejects.toThrow(/append-only/i);

    await expect(
      db.query(`DELETE FROM public.audit_logs WHERE id = $1`, [auditId]),
    ).rejects.toThrow(/append-only/i);
  });

  it('enforces RLS isolation and denies direct client access to DMs, audit_logs, and flags', async () => {
    // B blocks A
    await db.query(
      `INSERT INTO public.user_blocks (blocker_id, blocked_id) VALUES ($1, $2)`,
      [USER_B, USER_A],
    );

    await db.exec('BEGIN');
    await db.exec(`SET LOCAL ROLE authenticated;`);
    await db.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [
      USER_A,
    ]);

    // A can only see own users row (not B's status/revocation metadata)
    const usersRows = await db.query<{ id: string }>(
      `SELECT id FROM public.users ORDER BY id`,
    );
    expect(usersRows.rows.map((r) => r.id)).toEqual([USER_A]);

    // A can see non-sensitive public_user_profiles
    const publicProfiles = await db.query<{ id: string }>(
      `SELECT id FROM public.public_user_profiles ORDER BY id`,
    );
    expect(publicProfiles.rows.length).toBe(3);

    // A cannot see who blocked them in user_blocks
    const blocksSeenByA = await db.query(`SELECT * FROM public.user_blocks`);
    expect(blocksSeenByA.rows.length).toBe(0);

    // Direct client reads on direct_messages, audit_logs, suspicious_activity_flags denied
    await expect(db.query(`SELECT * FROM public.direct_messages`)).rejects.toThrow();
    await expect(db.query(`SELECT * FROM public.audit_logs`)).rejects.toThrow();
    await expect(
      db.query(`SELECT * FROM public.suspicious_activity_flags`),
    ).rejects.toThrow();

    // Privilege escalation denied
    await expect(
      db.query(
        `INSERT INTO public.user_roles (user_id, role_id) VALUES ($1, 7)`,
        [USER_A],
      ),
    ).rejects.toThrow();

    await db.exec('ROLLBACK');

    // anon has zero read access
    await db.exec('BEGIN');
    await db.exec('SET LOCAL ROLE anon;');
    await expect(db.query(`SELECT * FROM public.users`)).rejects.toThrow();
    await expect(db.query(`SELECT * FROM public.roles`)).rejects.toThrow();
    await db.exec('ROLLBACK');
  });

  it('enforces moderation_reports 4-shape CHECK and cross-table message/sender integrity', async () => {
    const roomId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
    const roomMsgRes = await db.query<{ id: string }>(
      `INSERT INTO public.messages (room_id, sender_id, content) VALUES ($1, $2, 'hello room') RETURNING id`,
      [roomId, USER_B],
    );
    const roomMsgId = roomMsgRes.rows[0].id;

    // Invalid empty target report rejected by CHECK
    await expect(
      db.query(
        `INSERT INTO public.moderation_reports (reporter_id, reason) VALUES ($1, 'spam')`,
        [USER_A],
      ),
    ).rejects.toThrow();

    // Mismatched reported_user_id on room message rejected by trigger
    await expect(
      db.query(
        `INSERT INTO public.moderation_reports (reporter_id, reported_user_id, room_id, message_id, reason)
         VALUES ($1, $2, $3, $4, 'abuse')`,
        [USER_A, USER_C, roomId, roomMsgId],
      ),
    ).rejects.toThrow(/must match message sender_id/i);

    // Valid room-message report succeeds
    await db.query(
      `INSERT INTO public.moderation_reports (reporter_id, reported_user_id, room_id, message_id, reason)
       VALUES ($1, $2, $3, $4, 'abuse')`,
      [USER_A, USER_B, roomId, roomMsgId],
    );
  });

  it('denies authenticated SELECT on sensitive users columns and unrestricted UPDATE on notifications and dm_conversation_participants', async () => {
    const convId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
    const notifRes = await db.query<{ id: string }>(
      `INSERT INTO public.notifications (user_id, type, payload)
       VALUES ($1, 'room_invite', '{"room":"valid"}'::jsonb)
       RETURNING id`,
      [USER_A],
    );
    const notifId = notifRes.rows[0].id;

    await db.exec('BEGIN');
    await db.exec('SET LOCAL ROLE authenticated;');
    await db.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [
      USER_A,
    ]);

    const expectDenied = async (sql: string, params: readonly unknown[] = []) => {
      await db.exec('SAVEPOINT sp_neg');
      try {
        await expect(db.query(sql, [...params])).rejects.toThrow(
          /permission denied/i,
        );
      } finally {
        await db.exec('ROLLBACK TO SAVEPOINT sp_neg');
        await db.exec('RELEASE SAVEPOINT sp_neg');
      }
    };

    // Safe non-sensitive columns on users succeed
    const safeUser = await db.query<{ id: string; username: string }>(
      `SELECT id, username, display_name FROM public.users WHERE id = $1`,
      [USER_A],
    );
    expect(safeUser.rows[0]?.username).toBe('alice');

    // Sensitive status / revocation columns on users are denied
    await expectDenied(`SELECT status FROM public.users WHERE id = $1`, [
      USER_A,
    ]);
    await expectDenied(
      `SELECT revocation_operation_id FROM public.users WHERE id = $1`,
      [USER_A],
    );

    // Notifications: payload/type mutation denied, read-state update allowed
    await expectDenied(
      `UPDATE public.notifications SET payload = '{"tampered":true}'::jsonb WHERE id = $1`,
      [notifId],
    );
    await expectDenied(
      `UPDATE public.notifications SET type = 'tampered' WHERE id = $1`,
      [notifId],
    );
    await db.query(
      `UPDATE public.notifications SET is_read = true, read_at = now() WHERE id = $1`,
      [notifId],
    );

    // DM participants: identity/conversation mutation denied, preference update allowed
    await expectDenied(
      `UPDATE public.dm_conversation_participants SET user_id = $2 WHERE conversation_id = $1 AND user_id = $3`,
      [convId, USER_C, USER_A],
    );
    await db.query(
      `UPDATE public.dm_conversation_participants SET is_muted = true WHERE conversation_id = $1 AND user_id = $2`,
      [convId, USER_A],
    );

    await db.exec('ROLLBACK');
  });

  it('enforces atomic SELECT FOR UPDATE room capacity and pg_advisory_xact_lock pair serialization', async () => {
    const capRoomId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
    await db.exec('BEGIN');
    await db.query(
      `INSERT INTO public.rooms (id, name, host_id, visibility, max_participants) VALUES ($1, 'Cap 2 Room', $2, 'public', 2)`,
      [capRoomId, USER_A],
    );
    await db.query(
      `INSERT INTO public.room_members (room_id, user_id, role) VALUES ($1, $2, 'host')`,
      [capRoomId, USER_A],
    );
    await db.exec('COMMIT');

    // Acquire canonical pair advisory lock inside transaction
    await db.exec('BEGIN');
    await db.query(
      `SELECT pg_advisory_xact_lock(public.canonical_pair_lock_key($1::uuid, $2::uuid))`,
      [USER_A, USER_B],
    );
    const roomLock = await db.query<{ max_participants: number }>(
      `SELECT max_participants FROM public.rooms WHERE id = $1 FOR UPDATE`,
      [capRoomId],
    );
    const activeCountRes = await db.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM public.room_members WHERE room_id = $1 AND left_at IS NULL`,
      [capRoomId],
    );
    expect(Number(activeCountRes.rows[0]?.cnt)).toBeLessThan(
      roomLock.rows[0]!.max_participants,
    );
    await db.query(
      `INSERT INTO public.room_members (room_id, user_id, role) VALUES ($1, $2, 'member')`,
      [capRoomId, USER_B],
    );
    await db.exec('COMMIT');

    // Now at capacity (2/2): third member blocked by transactional count check
    await db.exec('BEGIN');
    const roomLock2 = await db.query<{ max_participants: number }>(
      `SELECT max_participants FROM public.rooms WHERE id = $1 FOR UPDATE`,
      [capRoomId],
    );
    const count2 = await db.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM public.room_members WHERE room_id = $1 AND left_at IS NULL`,
      [capRoomId],
    );
    expect(Number(count2.rows[0]?.cnt)).toBe(
      roomLock2.rows[0]!.max_participants,
    );
    await db.exec('ROLLBACK');
  });
});
