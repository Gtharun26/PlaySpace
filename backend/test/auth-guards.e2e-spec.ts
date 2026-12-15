import { Controller, Get, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PGlite } from '@electric-sql/pglite';
import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type JSONWebKeySet,
} from 'jose';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import {
  DATABASE_ADAPTER,
  type DatabaseAdapter,
  type DbClient,
} from '../src/database/database.types';
import {
  AuthRevocationService,
  SOCKET_SESSION_EVICTOR,
} from '../src/modules/auth/auth-revocation.service';
import {
  RequireAal2,
  RequireFreshAuth,
  Roles,
} from '../src/modules/auth/decorators/auth.decorators';
import { JWT_KEY_RESOLVER } from '../src/modules/auth/jwt-verification.service';
import {
  SUPABASE_AUTH_GATEWAY,
  type SupabaseAuthGateway,
} from '../src/modules/auth/supabase-admin.service';

const MIGRATIONS_DIR = join(__dirname, '..', '..', 'database', 'migrations');
const USER_1 = '10000000-0000-4000-8000-000000000001';
const USER_2 = '10000000-0000-4000-8000-000000000002';

@Controller('admin/test-rbac')
class AdminRbacTestController {
  @Get('mfa-only')
  @Roles('super_admin')
  @RequireAal2()
  mfaOnly() {
    return { area: 'mfa-only' };
  }

  @Get('fresh-step-up')
  @Roles('super_admin')
  @RequireAal2()
  @RequireFreshAuth()
  freshStepUp() {
    return { area: 'fresh-step-up' };
  }
}

function createPgliteAdapter(db: PGlite): {
  adapter: DatabaseAdapter;
  setSimulateOutage: (down: boolean) => void;
} {
  let simulateOutage = false;
  let txQueue: Promise<unknown> = Promise.resolve();

  const runSerialized = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = txQueue.then(fn, fn);
    txQueue = next.catch(() => undefined);
    return next;
  };

  const makeClient = (): DbClient => ({
    query: async <T = Record<string, unknown>>(
      sql: string,
      params: readonly unknown[] = [],
    ) => {
      if (simulateOutage) {
        throw new Error('Simulated PostgreSQL outage');
      }
      const res = await db.query<T>(sql, [...params]);
      return {
        rows: res.rows,
        rowCount: res.rows.length,
      };
    },
  });

  const adapter: DatabaseAdapter = {
    query: async <T = Record<string, unknown>>(
      sql: string,
      params: readonly unknown[] = [],
    ) => {
      if (simulateOutage) {
        throw new Error('Simulated PostgreSQL outage');
      }
      const res = await db.query<T>(sql, [...params]);
      return {
        rows: res.rows,
        rowCount: res.rows.length,
      };
    },
    withTransaction: async <T>(fn: (client: DbClient) => Promise<T>) =>
      runSerialized(async () => {
        if (simulateOutage) {
          throw new Error('Simulated PostgreSQL outage');
        }
        await db.exec('BEGIN');
        try {
          const result = await fn(makeClient());
          await db.exec('COMMIT');
          return result;
        } catch (err) {
          await db.exec('ROLLBACK');
          throw err;
        }
      }),
  };

  return {
    adapter,
    setSimulateOutage: (down: boolean) => {
      simulateOutage = down;
    },
  };
}

describe('PLAYSPACE Auth, Guards, Revocation & Users Pipeline (e2e)', () => {
  let db: PGlite;
  let app: INestApplication;
  let setSimulateOutage: (down: boolean) => void;

  let keyPair1: CryptoKeyPair;
  let keyPair2: CryptoKeyPair;
  let jwkSet: JSONWebKeySet;

  const emailConfirmedMap = new Map<string, string | null>([
    [USER_1, '2026-12-14T10:00:00.000Z'],
    [USER_2, null],
  ]);
  let failGlobalRevoke = false;
  const evictedSessions: Array<{ userId: string; sessionKey: string }> = [];
  const evictedAllUsers: string[] = [];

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
      INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
        ('${USER_1}', 'u1@example.com', now()),
        ('${USER_2}', 'u2@example.com', null);
    `);

    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const file of files) {
      await db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }

    keyPair1 = await generateKeyPair('RS256');
    keyPair2 = await generateKeyPair('RS256');
    const jwk1 = {
      ...(await exportJWK(keyPair1.publicKey)),
      kid: 'key-1',
      alg: 'RS256',
      use: 'sig',
    };
    const jwk2 = {
      ...(await exportJWK(keyPair2.publicKey)),
      kid: 'key-2',
      alg: 'RS256',
      use: 'sig',
    };
    jwkSet = { keys: [jwk1, jwk2] };
    const localResolver = createLocalJWKSet(jwkSet);

    const pgliteBridge = createPgliteAdapter(db);
    setSimulateOutage = pgliteBridge.setSimulateOutage;

    const mockSupabaseGateway: SupabaseAuthGateway = {
      getEmailConfirmedAt: async (uid) => emailConfirmedMap.get(uid) ?? null,
      revokeGlobalSessions: async () => {
        if (failGlobalRevoke) {
          throw new Error('Upstream Supabase signOut failure');
        }
      },
    };

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [AdminRbacTestController],
    })
      .overrideProvider(DATABASE_ADAPTER)
      .useValue(pgliteBridge.adapter)
      .overrideProvider(JWT_KEY_RESOLVER)
      .useValue(localResolver)
      .overrideProvider(SUPABASE_AUTH_GATEWAY)
      .useValue(mockSupabaseGateway)
      .overrideProvider(SOCKET_SESSION_EVICTOR)
      .useValue({
        disconnectSessionSockets: async (
          userId: string,
          sessionKey: string,
        ) => {
          evictedSessions.push({ userId, sessionKey });
        },
        disconnectAllUserSockets: async (userId: string) => {
          evictedAllUsers.push(userId);
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  }, 30_000);

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    await db.close();
  });

  async function signJwt(options: {
    sub: string;
    kid?: string;
    key?: CryptoKey;
    iss?: string;
    aud?: string;
    iat?: number;
    exp?: number;
    nbf?: number;
    aal?: 'aal1' | 'aal2';
    session_id?: string;
    amr?: Array<{ method: string; timestamp: number }>;
    omitIat?: boolean;
  }): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const claims: Record<string, unknown> = {
      sub: options.sub,
      aal: options.aal ?? 'aal1',
    };
    if (options.session_id) {
      claims.session_id = options.session_id;
    }
    if (options.amr) {
      claims.amr = options.amr;
    }

    const builder = new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: options.kid ?? 'key-1' })
      .setIssuer(
        options.iss ?? 'https://example-project.supabase.co/auth/v1',
      )
      .setAudience(options.aud ?? 'authenticated')
      .setExpirationTime(options.exp ?? now + 300);

    if (!options.omitIat) {
      builder.setIssuedAt(options.iat ?? now);
    }
    if (options.nbf !== undefined) {
      builder.setNotBefore(options.nbf);
    }

    return builder.sign(options.key ?? (keyPair1.privateKey as CryptoKey));
  }

  const FALLBACK_SESSION_1 = 'csess_1234567890abcdef';
  const FALLBACK_SESSION_2 = 'csess_active_9876543210';

  it('rejects unauthenticated and invalid/wrong-iss/wrong-aud/expired/missing-iat JWTs with 401', async () => {
    await request(app.getHttpServer()).get('/api/v1/users/me').expect(401);

    const wrongIss = await signJwt({
      sub: USER_1,
      iss: 'https://evil.example.com/auth/v1',
    });
    await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${wrongIss}`)
      .expect(401);

    const wrongAud = await signJwt({ sub: USER_1, aud: 'wrong-aud' });
    await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${wrongAud}`)
      .expect(401);

    const expired = await signJwt({
      sub: USER_1,
      exp: Math.floor(Date.now() / 1000) - 60,
    });
    const expRes = await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${expired}`)
      .expect(401);
    expect(expRes.body.error.code).toBe('TOKEN_EXPIRED');

    const missingIat = await signJwt({ sub: USER_1, omitIat: true });
    await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${missingIat}`)
      .expect(401);

    const unsignedHeader = Buffer.from(
      JSON.stringify({ alg: 'none', typ: 'JWT' }),
    ).toString('base64url');
    const unsignedPayload = Buffer.from(
      JSON.stringify({ sub: USER_1, iat: Math.floor(Date.now() / 1000) }),
    ).toString('base64url');
    await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${unsignedHeader}.${unsignedPayload}.`)
      .expect(401);
  });

  it('rejects /users/me before sync (403 PROFILE_NOT_SYNCED) and blocks unverified email on /auth/sync (403 EMAIL_NOT_VERIFIED)', async () => {
    const tokenU1 = await signJwt({ sub: USER_1 });
    const meBeforeSync = await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${tokenU1}`)
      .expect(403);
    expect(meBeforeSync.body.error.code).toBe('PROFILE_NOT_SYNCED');

    const tokenU2 = await signJwt({ sub: USER_2 });
    const unverifiedSync = await request(app.getHttpServer())
      .post('/api/v1/auth/sync')
      .set('Authorization', `Bearer ${tokenU2}`)
      .send({ username: 'unverified_u2' })
      .expect(403);
    expect(unverifiedSync.body.error.code).toBe('EMAIL_NOT_VERIFIED');

    const u2Check = await db.query(
      `SELECT id FROM public.users WHERE id = $1`,
      [USER_2],
    );
    expect(u2Check.rows.length).toBe(0);
  });

  it('idempotently bootstraps player profile on /auth/sync, supports rotated JWKS kid, and updates profile/preferences', async () => {
    const tokenKey1 = await signJwt({
      sub: USER_1,
      kid: 'key-1',
      key: keyPair1.privateKey as CryptoKey,
    });

    const syncRes = await request(app.getHttpServer())
      .post('/api/v1/auth/sync')
      .set('Authorization', `Bearer ${tokenKey1}`)
      .send({
        username: 'alice_play',
        displayName: 'Alice P',
        clientSessionId: FALLBACK_SESSION_1,
      })
      .expect(200);

    expect(syncRes.body.data).toEqual({
      id: USER_1,
      username: 'alice_play',
      displayName: 'Alice P',
      avatarUrl: null,
      status: 'active',
      roles: ['player'],
    });

    await request(app.getHttpServer())
      .post('/api/v1/auth/sync')
      .set('Authorization', `Bearer ${tokenKey1}`)
      .send({ clientSessionId: FALLBACK_SESSION_2 })
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/auth/sync')
      .set('Authorization', `Bearer ${tokenKey1}`)
      .send({ roles: ['super_admin'] })
      .expect(400);

    const tokenKey2 = await signJwt({
      sub: USER_1,
      kid: 'key-2',
      key: keyPair2.privateKey as CryptoKey,
    });
    const meRes = await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${tokenKey2}`)
      .set('x-client-session-id', FALLBACK_SESSION_1)
      .expect(200);
    expect(meRes.body.data.username).toBe('alice_play');

    const patchProfile = await request(app.getHttpServer())
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${tokenKey2}`)
      .set('x-client-session-id', FALLBACK_SESSION_1)
      .send({ displayName: 'Alice Updated' })
      .expect(200);
    expect(patchProfile.body.data.displayName).toBe('Alice Updated');

    const patchPrefs = await request(app.getHttpServer())
      .patch('/api/v1/users/me/preferences')
      .set('Authorization', `Bearer ${tokenKey2}`)
      .set('x-client-session-id', FALLBACK_SESSION_1)
      .send({ privacyAllowDmFrom: 'none', uiTheme: 'dark' })
      .expect(200);
    expect(patchPrefs.body.data.privacyAllowDmFrom).toBe('none');
    expect(patchPrefs.body.data.uiTheme).toBe('dark');
  });

  it('enforces RBAC roles, aal2 MFA, and recent-auth step-up checks', async () => {
    const playerToken = await signJwt({
      sub: USER_1,
      aal: 'aal2',
      session_id: 'jwt-sess-rbac',
    });
    await request(app.getHttpServer())
      .get('/api/v1/admin/test-rbac/mfa-only')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(403);

    await db.query(
      `INSERT INTO public.user_roles (user_id, role_id) VALUES ($1, 7) ON CONFLICT DO NOTHING`,
      [USER_1],
    );

    const aal1Admin = await signJwt({
      sub: USER_1,
      aal: 'aal1',
      session_id: 'jwt-sess-rbac',
    });
    const mfaDenied = await request(app.getHttpServer())
      .get('/api/v1/admin/test-rbac/mfa-only')
      .set('Authorization', `Bearer ${aal1Admin}`)
      .expect(403);
    expect(mfaDenied.body.error.code).toBe('MFA_REQUIRED');

    const aal2NoAmr = await signJwt({
      sub: USER_1,
      aal: 'aal2',
      session_id: 'jwt-sess-rbac',
    });
    await request(app.getHttpServer())
      .get('/api/v1/admin/test-rbac/mfa-only')
      .set('Authorization', `Bearer ${aal2NoAmr}`)
      .expect(200);

    const freshDenied = await request(app.getHttpServer())
      .get('/api/v1/admin/test-rbac/fresh-step-up')
      .set('Authorization', `Bearer ${aal2NoAmr}`)
      .expect(403);
    expect(freshDenied.body.error.code).toBe('FRESH_AUTH_REQUIRED');

    const nowSec = Math.floor(Date.now() / 1000);
    const aal2Fresh = await signJwt({
      sub: USER_1,
      aal: 'aal2',
      session_id: 'jwt-sess-rbac',
      amr: [{ method: 'totp', timestamp: nowSec - 10 }],
    });
    await request(app.getHttpServer())
      .get('/api/v1/admin/test-rbac/fresh-step-up')
      .set('Authorization', `Bearer ${aal2Fresh}`)
      .expect(200);
  });

  it('blocks replayed HTTP JWTs after single-session logout across both session_id and fallback clientSessionId paths', async () => {
    const fallbackJwt = await signJwt({ sub: USER_1 });

    // Unknown clientSessionId rejected
    const unknownRes = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${fallbackJwt}`)
      .set('x-client-session-id', FALLBACK_SESSION_1)
      .send({ clientSessionId: 'unknown_session_999999999999' })
      .expect(403);
    expect(unknownRes.body.error.code).toBe('INVALID_SESSION_BINDING');

    // Logout FALLBACK_SESSION_1
    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${fallbackJwt}`)
      .set('x-client-session-id', FALLBACK_SESSION_1)
      .send({ clientSessionId: FALLBACK_SESSION_1 })
      .expect(200);
    expect(evictedSessions).toContainEqual({
      userId: USER_1,
      sessionKey: FALLBACK_SESSION_1,
    });

    // Replaying copied fallback JWT with revoked x-client-session-id -> 401 TOKEN_REVOKED
    const replayRevokedFallback = await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${fallbackJwt}`)
      .set('x-client-session-id', FALLBACK_SESSION_1)
      .expect(401);
    expect(replayRevokedFallback.body.error.code).toBe('TOKEN_REVOKED');

    // Replaying copied fallback JWT with header stripped -> 403 INVALID_SESSION_BINDING
    const replayStripped = await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${fallbackJwt}`)
      .expect(403);
    expect(replayStripped.body.error.code).toBe('INVALID_SESSION_BINDING');

    // Other active fallback session remains valid
    await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${fallbackJwt}`)
      .set('x-client-session-id', FALLBACK_SESSION_2)
      .expect(200);

    // JWT session_id path: logout jwt-sess-A, verify replay of jwt-sess-A fails with 401 while jwt-sess-B stays valid
    const jwtSessA = await signJwt({ sub: USER_1, session_id: 'jwt-sess-A' });
    const jwtSessB = await signJwt({ sub: USER_1, session_id: 'jwt-sess-B' });

    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${jwtSessA}`)
      .send({})
      .expect(200);

    const replayJwtSessA = await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${jwtSessA}`)
      .expect(401);
    expect(replayJwtSessA.body.error.code).toBe('TOKEN_REVOKED');

    await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${jwtSessB}`)
      .expect(200);

    // Finding P1: /auth/sync must also enforce individual session revocation
    await request(app.getHttpServer())
      .post('/api/v1/auth/sync')
      .set('Authorization', `Bearer ${jwtSessA}`)
      .send({})
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/sync')
      .set('Authorization', `Bearer ${jwtSessB}`)
      .send({})
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/auth/sync')
      .set('Authorization', `Bearer ${fallbackJwt}`)
      .set('x-client-session-id', FALLBACK_SESSION_1)
      .send({})
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/sync')
      .set('Authorization', `Bearer ${fallbackJwt}`)
      .send({})
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/auth/sync')
      .set('Authorization', `Bearer ${fallbackJwt}`)
      .set('x-client-session-id', FALLBACK_SESSION_2)
      .send({})
      .expect(200);
  });

  it('allows logout-all continuation during revocation_in_progress, recovers after restart, and coalesces repeated revocations', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const oldToken = await signJwt({
      sub: USER_1,
      iat: nowSec - 5,
      session_id: 'jwt-sess-global',
    });

    // Partial failure in Stage 3 returns 202 pending and blocks normal endpoints
    failGlobalRevoke = true;
    const pendingRes = await request(app.getHttpServer())
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${oldToken}`)
      .expect(202);
    expect(pendingRes.body.data.authRevocationStatus).toBe('pending');
    expect(evictedAllUsers).toContain(USER_1);

    const blockedWhilePending = await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${oldToken}`)
      .expect(401);
    expect(blockedWhilePending.body.error.code).toBe('TOKEN_REVOKED');

    // Concurrent retry while error recorded is reachable on /auth/logout-all (@AllowDuringRevocation)
    failGlobalRevoke = false;
    const continuedRes = await request(app.getHttpServer())
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${oldToken}`)
      .expect(200);
    expect(continuedRes.body.data.authRevocationStatus).toBe('completed');
    expect(continuedRes.body.data.operationId).toBe(
      pendingRes.body.data.operationId,
    );

    // Old token strictly rejected after Stage 4 completion
    const revokedOldRes = await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${oldToken}`)
      .expect(401);
    expect(revokedOldRes.body.error.code).toBe('TOKEN_REVOKED');

    // Live logout-all failure -> retry via @AllowDuringRevocation() -> completed
    await db.query(
      `UPDATE public.users
       SET revocation_in_progress = false,
           revocation_stage = 'completed',
           revocation_attempts = 0,
           last_error = NULL
       WHERE id = $1`,
      [USER_1],
    );
    const liveRetryToken = await signJwt({
      sub: USER_1,
      iat: Math.floor(Date.now() / 1000) + 1,
      session_id: 'jwt-sess-live-retry',
    });
    failGlobalRevoke = true;
    const failedLiveRes = await request(app.getHttpServer())
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${liveRetryToken}`)
      .expect(202);
    expect(failedLiveRes.body.data.authRevocationStatus).toBe('pending');
    const failedState = await db.query<{
      revocation_in_progress: boolean;
      revocation_attempts: number;
    }>(
      `SELECT revocation_in_progress, revocation_attempts FROM public.users WHERE id = $1`,
      [USER_1],
    );
    expect(failedState.rows[0]?.revocation_in_progress).toBe(true);
    expect(failedState.rows[0]?.revocation_attempts).toBeGreaterThanOrEqual(1);

    failGlobalRevoke = false;
    const retryLiveRes = await request(app.getHttpServer())
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${liveRetryToken}`)
      .expect(200);
    expect(retryLiveRes.body.data.authRevocationStatus).toBe('completed');

    // Simulated backend restart recovery from pending_ws -> completed (no caller JWT, no auth.sessions SQL)
    await db.query(
      `UPDATE public.users
       SET revocation_in_progress = true,
           revocation_operation_id = gen_random_uuid(),
           revocation_stage = 'pending_ws',
           lease_expires_at = now() - interval '10 seconds',
           last_error = NULL
       WHERE id = $1`,
      [USER_1],
    );
    const revocationService = app.get(AuthRevocationService);
    const swept = await revocationService.recoverIncompleteRevocations(
      'worker-after-restart',
    );
    expect(swept).toBe(1);

    const stateAfterSweep = await db.query<{
      revocation_in_progress: boolean;
      revocation_stage: string;
      last_error: string | null;
    }>(
      `SELECT revocation_in_progress, revocation_stage, last_error FROM public.users WHERE id = $1`,
      [USER_1],
    );
    expect(stateAfterSweep.rows[0]?.revocation_in_progress).toBe(false);
    expect(stateAfterSweep.rows[0]?.revocation_stage).toBe('completed');
    expect(stateAfterSweep.rows[0]?.last_error).toBe(
      'SUPABASE_GLOBAL_SIGNOUT_DEFERRED_NO_JWT',
    );

    // Repeated concurrent logout-all while an active in-progress lease has no error coalesces onto same operationId
    await db.query(
      `UPDATE public.users
       SET revocation_in_progress = true,
           revocation_operation_id = '99999999-9999-4999-8999-999999999999',
           revocation_stage = 'pending_ws',
           lease_expires_at = now() + interval '30 seconds',
           last_error = NULL
       WHERE id = $1`,
      [USER_1],
    );
    const futureToken = await signJwt({
      sub: USER_1,
      iat: Math.floor(Date.now() / 1000) + 5,
      session_id: 'jwt-sess-post-revoke',
    });
    const coalescedRes = await request(app.getHttpServer())
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${futureToken}`)
      .expect(202);
    expect(coalescedRes.body.data.operationId).toBe(
      '99999999-9999-4999-8999-999999999999',
    );

    // Clear state and verify post-revocation token access succeeds
    await db.query(
      `UPDATE public.users SET revocation_in_progress = false, revocation_stage = 'completed' WHERE id = $1`,
      [USER_1],
    );
    await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${futureToken}`)
      .expect(200);
  });

  it('rejects suspended/banned accounts (403) and fails closed (503) when PostgreSQL is unavailable', async () => {
    const validToken = await signJwt({
      sub: USER_1,
      iat: Math.floor(Date.now() / 1000) + 10,
      session_id: 'jwt-sess-status-check',
    });

    await db.query(
      `UPDATE public.users SET status = 'suspended', suspended_until = now() + interval '1 hour' WHERE id = $1`,
      [USER_1],
    );
    const suspRes = await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${validToken}`)
      .expect(403);
    expect(suspRes.body.error.code).toBe('ACCOUNT_SUSPENDED');

    await db.query(
      `UPDATE public.users SET status = 'banned', suspended_until = NULL WHERE id = $1`,
      [USER_1],
    );
    const banRes = await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${validToken}`)
      .expect(403);
    expect(banRes.body.error.code).toBe('ACCOUNT_BANNED');

    await db.query(
      `UPDATE public.users SET status = 'active' WHERE id = $1`,
      [USER_1],
    );

    setSimulateOutage(true);
    try {
      const outageRes = await request(app.getHttpServer())
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${validToken}`)
        .expect(503);
      expect(outageRes.body.error.code).toBe('SERVICE_UNAVAILABLE');
    } finally {
      setSimulateOutage(false);
    }
  });

  it('rejects first-time profile bootstrap on /auth/sync without session_id or clientSessionId and rolls back profile creation', async () => {
    const NEW_USER_ID = '55555555-5555-4555-8555-555555555555';

    await db.query(
      `INSERT INTO auth.users (id, email, email_confirmed_at)
       VALUES ($1, 'newbootstrap@example.com', now())
       ON CONFLICT (id) DO NOTHING`,
      [NEW_USER_ID],
    );
    emailConfirmedMap.set(NEW_USER_ID, new Date().toISOString());

    const noSessionBootstrapJwt = await signJwt({
      sub: NEW_USER_ID,
    });

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/sync')
      .set('Authorization', `Bearer ${noSessionBootstrapJwt}`)
      .send({ username: 'should_not_bootstrap' })
      .expect(403);

    expect(res.body.error.code).toBe('INVALID_SESSION_BINDING');
    expect(res.body.data).toBeUndefined();

    const userCount = await db.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM public.users WHERE id = $1`,
      [NEW_USER_ID],
    );
    expect(Number(userCount.rows[0]?.cnt ?? 0)).toBe(0);
  });
});
