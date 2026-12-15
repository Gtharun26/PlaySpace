import * as fs from 'node:fs';
import * as path from 'node:path';
import { Pool } from 'pg';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const describePg = TEST_DATABASE_URL ? describe : describe.skip;

if (!TEST_DATABASE_URL) {
  // Explicitly log why this suite is skipped in environments without a real PostgreSQL server.
  // PGlite WASM is single-connection/in-process and cannot verify real multi-connection locking.
  // CI runs this suite against postgres:16-alpine with TEST_DATABASE_URL set.
  console.warn(
    '[postgres-concurrency.e2e-spec] Skipping real PostgreSQL multi-connection concurrency tests: TEST_DATABASE_URL is not set.',
  );
}

describePg('PostgreSQL Multi-Connection Concurrency (Real PG Server)', () => {
  let pool: Pool;
  const u1 = '11111111-1111-4111-8111-111111111111';
  const u2 = '22222222-2222-4222-8222-222222222222';
  const u3 = '33333333-3333-4333-8333-333333333333';
  const u4 = '44444444-4444-4444-8444-444444444444';

  beforeAll(async () => {
    pool = new Pool({
      connectionString: TEST_DATABASE_URL,
      max: 6,
      connectionTimeoutMillis: 5000,
    });

    const client = await pool.connect();
    try {
      // Provide minimal auth.users shim if running against vanilla postgres:16-alpine
      await client.query(`
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
        END
        $$;
        CREATE SCHEMA IF NOT EXISTS auth;
        CREATE TABLE IF NOT EXISTS auth.users (
          id uuid PRIMARY KEY,
          email text,
          created_at timestamptz DEFAULT now()
        );
        CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
          SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
        $$;
      `);

      const migrationsDir = path.resolve(__dirname, '../../database/migrations');
      const migrationFiles = fs
        .readdirSync(migrationsDir)
        .filter((f) => f.endsWith('.sql'))
        .sort();

      for (const file of migrationFiles) {
        const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
        await client.query(sql);
      }

      // Seed test auth.users and public.users
      for (const [idx, id] of [u1, u2, u3, u4].entries()) {
        await client.query(
          `INSERT INTO auth.users (id, email) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING`,
          [id, `pgtest${idx + 1}@example.com`],
        );
        await client.query(
          `INSERT INTO public.users (id, username, display_name, status)
           VALUES ($1, $2, $3, 'active')
           ON CONFLICT (id) DO NOTHING`,
          [id, `pgtest_${idx + 1}`, `PG Test ${idx + 1}`],
        );
      }
    } finally {
      client.release();
    }
  }, 30000);

  afterAll(async () => {
    if (pool) {
      await pool.end();
    }
  });

  it('blocks second connection on pg_advisory_xact_lock(canonical_pair_lock_key) until first commits', async () => {
    const conn1 = await pool.connect();
    const conn2 = await pool.connect();

    try {
      await conn1.query('BEGIN');
      await conn1.query('SET LOCAL lock_timeout = 5000');
      await conn1.query('SELECT pg_advisory_xact_lock(public.canonical_pair_lock_key($1::uuid, $2::uuid))', [u1, u2]);

      let conn2Acquired = false;
      const conn2Promise = (async () => {
        await conn2.query('BEGIN');
        await conn2.query('SET LOCAL lock_timeout = 5000');
        await conn2.query('SELECT pg_advisory_xact_lock(public.canonical_pair_lock_key($1::uuid, $2::uuid))', [u2, u1]);
        conn2Acquired = true;
        await conn2.query('COMMIT');
      })();

      // Give conn2 a brief moment to hit the lock
      await new Promise((r) => setTimeout(r, 150));
      expect(conn2Acquired).toBe(false);

      await conn1.query('COMMIT');
      await conn2Promise;
      expect(conn2Acquired).toBe(true);
    } finally {
      conn1.release();
      conn2.release();
    }
  }, 10000);

  it('releases pg_advisory_xact_lock on ROLLBACK so second connection proceeds', async () => {
    const conn1 = await pool.connect();
    const conn2 = await pool.connect();

    try {
      await conn1.query('BEGIN');
      await conn1.query('SELECT pg_advisory_xact_lock(public.canonical_pair_lock_key($1::uuid, $2::uuid))', [u1, u2]);

      let conn2Acquired = false;
      const conn2Promise = (async () => {
        await conn2.query('BEGIN');
        await conn2.query('SET LOCAL lock_timeout = 5000');
        await conn2.query('SELECT pg_advisory_xact_lock(public.canonical_pair_lock_key($1::uuid, $2::uuid))', [u1, u2]);
        conn2Acquired = true;
        await conn2.query('COMMIT');
      })();

      await new Promise((r) => setTimeout(r, 150));
      expect(conn2Acquired).toBe(false);

      await conn1.query('ROLLBACK');
      await conn2Promise;
      expect(conn2Acquired).toBe(true);
    } finally {
      conn1.release();
      conn2.release();
    }
  }, 10000);

  it('enforces room max_participants under concurrent SELECT ... FOR UPDATE joins', async () => {
    const roomId = '99999999-9999-4999-8999-999999999999';
    const setupClient = await pool.connect();
    try {
      await setupClient.query('BEGIN');
      await setupClient.query(
        `INSERT INTO public.rooms (id, name, visibility, status, max_participants, host_id)
         VALUES ($1, 'Concurrency Room', 'public', 'active', 2, $2)
         ON CONFLICT (id) DO UPDATE SET max_participants = 2, status = 'active'`,
        [roomId, u1],
      );
      await setupClient.query(`DELETE FROM public.room_members WHERE room_id = $1`, [roomId]);
      await setupClient.query(
        `INSERT INTO public.room_members (room_id, user_id, role)
         VALUES ($1, $2, 'host')`,
        [roomId, u1],
      );
      await setupClient.query('COMMIT');
    } finally {
      setupClient.release();
    }

    const tryJoin = async (userId: string): Promise<'joined' | 'full'> => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SET LOCAL lock_timeout = 5000');
        const roomRes = await client.query<{ max_participants: number }>(
          `SELECT max_participants FROM public.rooms WHERE id = $1 FOR UPDATE`,
          [roomId],
        );
        const maxParticipants = roomRes.rows[0].max_participants;
        const countRes = await client.query<{ cnt: string }>(
          `SELECT count(*)::text AS cnt FROM public.room_members WHERE room_id = $1 AND left_at IS NULL`,
          [roomId],
        );
        const activeCount = Number(countRes.rows[0].cnt);
        if (activeCount >= maxParticipants) {
          await client.query('ROLLBACK');
          return 'full';
        }
        await client.query(
          `INSERT INTO public.room_members (room_id, user_id, role)
           VALUES ($1, $2, 'member')`,
          [roomId, userId],
        );
        await client.query('COMMIT');
        return 'joined';
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    };

    const results = await Promise.all([tryJoin(u2), tryJoin(u3), tryJoin(u4)]);
    const joinedCount = results.filter((r) => r === 'joined').length;
    const fullCount = results.filter((r) => r === 'full').length;

    expect(joinedCount).toBe(1);
    expect(fullCount).toBe(2);

    const verifyClient = await pool.connect();
    try {
      const finalCount = await verifyClient.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM public.room_members WHERE room_id = $1 AND left_at IS NULL`,
        [roomId],
      );
      expect(Number(finalCount.rows[0].cnt)).toBe(2);
    } finally {
      verifyClient.release();
    }
  }, 15000);
});
