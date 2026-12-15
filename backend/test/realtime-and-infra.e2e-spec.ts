import { Controller, Get, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Throttle } from '@nestjs/throttler';
import { PGlite } from '@electric-sql/pglite';
import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  SignJWT,
} from 'jose';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import {
  DATABASE_ADAPTER,
  type DatabaseAdapter,
  type DbClient,
} from '../src/database/database.types';
import { Public } from '../src/modules/auth/decorators/auth.decorators';
import { JWT_KEY_RESOLVER } from '../src/modules/auth/jwt-verification.service';
import {
  SUPABASE_AUTH_GATEWAY,
  type SupabaseAuthGateway,
} from '../src/modules/auth/supabase-admin.service';

const MIGRATIONS_DIR = join(__dirname, '..', '..', 'database', 'migrations');
const USER_WS = '20000000-0000-4000-8000-000000000001';

@Public()
@Controller('test-throttle')
class ThrottleTestController {
  @Get('limited')
  @Throttle({ default: { limit: 2, ttl: 60_000 } })
  limited() {
    return { ok: true };
  }
}

describe('PLAYSPACE WebSocket Gateway, Readiness & Throttling (e2e)', () => {
  let db: PGlite;
  let app: INestApplication;
  let baseUrl: string;
  let simulateOutage = false;
  let keyPair: CryptoKeyPair;

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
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
        email_confirmed_at timestamptz
      );
      CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
      $$;
      INSERT INTO auth.users (id, email, email_confirmed_at)
      VALUES ('${USER_WS}', 'ws@example.com', now());
    `);

    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const file of files) {
      await db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }

    keyPair = await generateKeyPair('RS256');
    const jwk = {
      ...(await exportJWK(keyPair.publicKey)),
      kid: 'ws-key-1',
      alg: 'RS256',
      use: 'sig',
    };
    const resolver = createLocalJWKSet({ keys: [jwk] });

    let txQueue: Promise<unknown> = Promise.resolve();
    const runSerialized = <T>(fn: () => Promise<T>): Promise<T> => {
      const next = txQueue.then(fn, fn);
      txQueue = next.catch(() => undefined);
      return next;
    };

    const adapter: DatabaseAdapter = {
      query: async <T = Record<string, unknown>>(
        sql: string,
        params: readonly unknown[] = [],
      ) => {
        if (simulateOutage) {
          throw new Error('Simulated outage');
        }
        const res = await db.query<T>(sql, [...params]);
        return { rows: res.rows, rowCount: res.rows.length };
      },
      withTransaction: async <T>(fn: (client: DbClient) => Promise<T>) =>
        runSerialized(async () => {
          if (simulateOutage) {
            throw new Error('Simulated outage');
          }
          await db.exec('BEGIN');
          try {
            const client: DbClient = {
              query: async <R = Record<string, unknown>>(
                sql: string,
                params: readonly unknown[] = [],
              ) => {
                const res = await db.query<R>(sql, [...params]);
                return { rows: res.rows, rowCount: res.rows.length };
              },
            };
            const out = await fn(client);
            await db.exec('COMMIT');
            return out;
          } catch (err) {
            await db.exec('ROLLBACK');
            throw err;
          }
        }),
    };

    const mockSupabase: SupabaseAuthGateway = {
      getEmailConfirmedAt: async () => '2026-12-14T10:00:00.000Z',
      revokeGlobalSessions: async () => undefined,
    };

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [ThrottleTestController],
    })
      .overrideProvider(DATABASE_ADAPTER)
      .useValue(adapter)
      .overrideProvider(JWT_KEY_RESOLVER)
      .useValue(resolver)
      .overrideProvider(SUPABASE_AUTH_GATEWAY)
      .useValue(mockSupabase)
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.listen(0);
    const addr = app.getHttpServer().address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  }, 30_000);

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    await db.close();
  });

  async function issueToken(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ sub: USER_WS, aal: 'aal1' })
      .setProtectedHeader({ alg: 'RS256', kid: 'ws-key-1' })
      .setIssuer('https://example-project.supabase.co/auth/v1')
      .setAudience('authenticated')
      .setIssuedAt(now)
      .setExpirationTime(now + 300)
      .sign(keyPair.privateKey as CryptoKey);
  }

  it('reports PostgreSQL readiness accurately (200 up, 503 down)', async () => {
    const upRes = await request(app.getHttpServer())
      .get('/api/v1/health/ready')
      .expect(200);
    expect(upRes.body.data).toEqual({
      status: 'ok',
      check: 'readiness',
      service: 'playspace-backend',
      environment: 'test',
      dependencies: { postgresql: 'up' },
    });

    simulateOutage = true;
    try {
      const downRes = await request(app.getHttpServer())
        .get('/api/v1/health/ready')
        .expect(503);
      expect(downRes.body.error.code).toBe('SERVICE_UNAVAILABLE');
    } finally {
      simulateOutage = false;
    }
  });

  it('enforces rate limiting with 429 RATE_LIMIT_EXCEEDED', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/test-throttle/limited')
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/test-throttle/limited')
      .expect(200);

    const throttled = await request(app.getHttpServer())
      .get('/api/v1/test-throttle/limited')
      .expect(429);
    expect(throttled.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });

  it('rejects unauthenticated WS handshake, accepts authenticated sessions, and isolates single-session eviction', async () => {
    const withTimeout = <T>(promise: Promise<T>, step: string, ms = 3000) =>
      Promise.race([
        promise,
        new Promise<never>((_, rej) =>
          setTimeout(() => rej(new Error(`Timed out at step: ${step}`)), ms),
        ),
      ]);

    const jwt = await issueToken();
    const sess1 = 'ws_sess_alpha_1234567890';
    const sess2 = 'ws_sess_beta_12345678901';

    await withTimeout(
      request(app.getHttpServer())
        .post('/api/v1/auth/sync')
        .set('Authorization', `Bearer ${jwt}`)
        .send({ username: 'ws_player', clientSessionId: sess1 })
        .expect(200),
      'auth_sync_1',
    );

    await withTimeout(
      request(app.getHttpServer())
        .post('/api/v1/auth/sync')
        .set('Authorization', `Bearer ${jwt}`)
        .send({ clientSessionId: sess2 })
        .expect(200),
      'auth_sync_2',
    );

    // Unauthenticated client rejected with system:error + disconnect
    await withTimeout(
      new Promise<void>((resolve, reject) => {
        const badClient: Socket = io(`${baseUrl}/ws`, {
          transports: ['websocket'],
          reconnection: false,
        });
        let sawError = false;
        badClient.on('system:error', (payload: { data?: { code?: string } }) => {
          sawError = payload.data?.code === 'UNAUTHORIZED';
        });
        badClient.on('disconnect', () => {
          try {
            expect(sawError).toBe(true);
            resolve();
          } catch (err) {
            reject(err);
          }
        });
        badClient.on('connect_error', (err) => {
          badClient.close();
          reject(new Error(`badClient connect_error: ${err.message}`));
        });
      }),
      'badClient_reject',
    );

    // Connect two authenticated sessions
    const client1 = io(`${baseUrl}/ws`, {
      transports: ['websocket'],
      reconnection: false,
      auth: { token: jwt, clientSessionId: sess1 },
    });
    const client2 = io(`${baseUrl}/ws`, {
      transports: ['websocket'],
      reconnection: false,
      auth: { token: jwt, clientSessionId: sess2 },
    });

    await withTimeout(
      Promise.all([
        new Promise<void>((res, rej) => {
          client1.on('connect', () => res());
          client1.on('connect_error', rej);
        }),
        new Promise<void>((res, rej) => {
          client2.on('connect', () => res());
          client2.on('connect_error', rej);
        }),
      ]),
      'clients_connect',
    );

    try {
      const pong = await withTimeout(
        new Promise<{ ok: boolean; data?: { event?: string } }>((resolve) => {
          client1.emit('system:ping', { hello: 'playspace' }, resolve);
        }),
        'system_ping',
      );
      expect(pong.ok).toBe(true);
      expect(pong.data?.event).toBe('system:pong');

      // Logout sess1 -> client1 gets system:force_disconnect and disconnects, client2 remains active
      const client1Disconnected = withTimeout(
        new Promise<string>((resolve) => {
          let reason = '';
          client1.on(
            'system:force_disconnect',
            (evt: { data?: { reason?: string } }) => {
              reason = evt.data?.reason ?? '';
            },
          );
          client1.on('disconnect', () => resolve(reason));
        }),
        'client1_disconnect',
      );

      await withTimeout(
        request(app.getHttpServer())
          .post('/api/v1/auth/logout')
          .set('Authorization', `Bearer ${jwt}`)
          .set('x-client-session-id', sess1)
          .send({ clientSessionId: sess1 })
          .expect(200),
        'auth_logout',
      );

      const evictedReason = await client1Disconnected;
      expect(evictedReason).toBe('SESSION_LOGOUT');
      expect(client2.connected).toBe(true);
    } finally {
      client1.close();
      client2.close();
    }
  }, 15_000);
});
