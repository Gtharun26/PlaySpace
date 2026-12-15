import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { DbClient } from '../../database/database.types';
import { DatabaseService } from '../../database/database.service';
import { SupabaseAdminService } from './supabase-admin.service';

export interface SocketSessionEvictor {
  disconnectSessionSockets(userId: string, sessionKey: string): Promise<void>;
  disconnectAllUserSockets(userId: string): Promise<void>;
}

export const SOCKET_SESSION_EVICTOR = Symbol('SOCKET_SESSION_EVICTOR');

export interface RevocationCheckRow {
  status: 'active' | 'suspended' | 'banned';
  deleted_at: string | null;
  revocation_in_progress: boolean;
  tokens_valid_after_epoch: number | null;
}

export interface GlobalRevocationResult {
  operationId: string;
  authRevocationStatus: 'completed' | 'pending';
}

interface ClaimedRecoveryRow {
  id: string;
  revocation_operation_id: string;
  revocation_stage: 'pending_ws' | 'pending_supabase' | 'supabase_revoked';
  lease_fencing_token: number;
}

const DEFAULT_BINDING_TTL_DAYS = 30;
const LEASE_DURATION_SECONDS = 30;
const WORKER_POLL_INTERVAL_MS = 15_000;

/**
 * Implements durable cooperative session bindings/tombstones, single-session
 * HTTP/WS revocation enforcement, inclusive `iat <= tokens_valid_after_epoch`
 * revocation checks, and the 4-stage fenced global sign-out state machine.
 */
@Injectable()
export class AuthRevocationService implements OnModuleDestroy {
  private readonly logger = new Logger(AuthRevocationService.name);
  private readonly workerId = `worker-${randomUUID()}`;
  private recoveryTimer?: NodeJS.Timeout;

  constructor(
    private readonly db: DatabaseService,
    private readonly supabaseAdmin: SupabaseAdminService,
    @Optional()
    @Inject(SOCKET_SESSION_EVICTOR)
    private readonly socketEvictor?: SocketSessionEvictor,
  ) {
    if (process.env.NODE_ENV !== 'test') {
      this.recoveryTimer = setInterval(() => {
        void this.recoverIncompleteRevocations();
      }, WORKER_POLL_INTERVAL_MS);
      this.recoveryTimer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.recoveryTimer) {
      clearInterval(this.recoveryTimer);
      this.recoveryTimer = undefined;
    }
  }

  /**
   * Enforces inclusive boundary `iat <= tokens_valid_after_epoch` and
   * rejects tokens while `revocation_in_progress = true` (unless explicitly
   * continuing `logout-all` under `@AllowDuringRevocation()`).
   */
  assertTokenNotRevoked(
    row: RevocationCheckRow,
    tokenIat: number,
    allowDuringInProgress = false,
  ): void {
    if (
      row.tokens_valid_after_epoch !== null &&
      tokenIat <= row.tokens_valid_after_epoch
    ) {
      throw new UnauthorizedException({
        code: 'TOKEN_REVOKED',
        message: 'Access token has been revoked.',
      });
    }

    if (row.revocation_in_progress && !allowDuringInProgress) {
      throw new UnauthorizedException({
        code: 'TOKEN_REVOKED',
        message: 'Session revocation is currently in progress.',
      });
    }
  }

  /**
   * Enforces single-session revocation across both JWT `session_id` and
   * fallback `clientSessionId` paths on protected HTTP and WebSocket requests.
   */
  async assertSessionNotLoggedOut(
    userId: string,
    verifiedJwtSessionId: string | undefined,
    fallbackClientSessionId: string | undefined,
  ): Promise<void> {
    if (verifiedJwtSessionId) {
      const res = await this.db.queryFailClosed<{
        status: 'active' | 'revoked';
      }>(
        `SELECT status
         FROM public.auth_session_bindings
         WHERE user_id = $1 AND client_session_id = $2`,
        [userId, verifiedJwtSessionId],
      );

      if (res.rows[0]?.status === 'revoked') {
        throw new UnauthorizedException({
          code: 'TOKEN_REVOKED',
          message: 'This session has been logged out.',
        });
      }
      return;
    }

    if (fallbackClientSessionId) {
      const res = await this.db.queryFailClosed<{
        status: 'active' | 'revoked';
        expires_at: string;
      }>(
        `SELECT status, expires_at::text
         FROM public.auth_session_bindings
         WHERE user_id = $1 AND client_session_id = $2`,
        [userId, fallbackClientSessionId],
      );

      if (res.rows.length === 0) {
        throw new ForbiddenException({
          code: 'INVALID_SESSION_BINDING',
          message: 'No active binding exists for this session identifier.',
        });
      }

      const row = res.rows[0]!;
      if (row.status === 'revoked') {
        throw new UnauthorizedException({
          code: 'TOKEN_REVOKED',
          message: 'This session has been logged out.',
        });
      }
      if (new Date(row.expires_at).getTime() <= Date.now()) {
        throw new ForbiddenException({
          code: 'INVALID_SESSION_BINDING',
          message: 'Session binding has expired.',
        });
      }
      return;
    }

    // If JWT lacks session_id and caller omitted x-client-session-id, prevent
    // replay bypass whenever the account has registered cooperative bindings.
    const bindingsCheck = await this.db.queryFailClosed<{ has_any: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM public.auth_session_bindings WHERE user_id = $1
       ) AS has_any`,
      [userId],
    );
    if (bindingsCheck.rows[0]?.has_any) {
      throw new ForbiddenException({
        code: 'INVALID_SESSION_BINDING',
        message: 'Session binding identifier is required for this session.',
      });
    }
  }

  async registerOrValidateSessionBinding(
    client: DbClient,
    userId: string,
    clientSessionId: string,
  ): Promise<void> {
    const existing = await client.query<{
      status: 'active' | 'revoked';
      expires_at: string;
    }>(
      `SELECT status, expires_at::text
       FROM public.auth_session_bindings
       WHERE user_id = $1 AND client_session_id = $2
       FOR UPDATE`,
      [userId, clientSessionId],
    );

    if (existing.rows.length > 0) {
      const row = existing.rows[0]!;
      const expired = new Date(row.expires_at).getTime() <= Date.now();
      if (row.status === 'revoked') {
        throw new UnauthorizedException({
          code: 'TOKEN_REVOKED',
          message: 'Session has been logged out.',
        });
      }
      if (row.status !== 'active' || expired) {
        throw new ForbiddenException({
          code: 'INVALID_SESSION_BINDING',
          message: 'Session identifier is revoked or expired.',
        });
      }
      return;
    }

    const expiresAt = new Date(
      Date.now() + DEFAULT_BINDING_TTL_DAYS * 86_400_000,
    ).toISOString();

    await client.query(
      `INSERT INTO public.auth_session_bindings (user_id, client_session_id, status, expires_at)
       VALUES ($1, $2, 'active', $3)
       ON CONFLICT (user_id, client_session_id) DO NOTHING`,
      [userId, clientSessionId, expiresAt],
    );
  }

  async validateExistingSessionBinding(
    client: DbClient,
    userId: string,
    sessionKey: string,
  ): Promise<void> {
    const existing = await client.query<{
      status: 'active' | 'revoked';
      expires_at: string;
    }>(
      `SELECT status, expires_at::text
       FROM public.auth_session_bindings
       WHERE user_id = $1 AND client_session_id = $2`,
      [userId, sessionKey],
    );

    if (existing.rows.length === 0) {
      throw new ForbiddenException({
        code: 'INVALID_SESSION_BINDING',
        message: 'No active binding exists for this session identifier.',
      });
    }

    const row = existing.rows[0]!;
    if (
      row.status !== 'active' ||
      new Date(row.expires_at).getTime() <= Date.now()
    ) {
      throw new ForbiddenException({
        code: 'INVALID_SESSION_BINDING',
        message: 'Session identifier is already revoked or expired.',
      });
    }
  }

  async logoutSingleSession(
    userId: string,
    verifiedJwtSessionId: string | undefined,
    fallbackClientSessionId: string | undefined,
  ): Promise<{ revokedSessionKey: string }> {
    const effectiveKey = verifiedJwtSessionId ?? fallbackClientSessionId;
    if (!effectiveKey) {
      throw new ForbiddenException({
        code: 'INVALID_SESSION_BINDING',
        message: 'Session identifier is required to revoke current session.',
      });
    }

    await this.db.withTransaction(async (client) => {
      const userRow = await this.db.lockCanonicalUserForShare<RevocationCheckRow>(
        client,
        userId,
      );
      if (!userRow) {
        throw new ForbiddenException({
          code: 'INVALID_SESSION_BINDING',
          message: 'User profile not found.',
        });
      }

      if (!verifiedJwtSessionId && fallbackClientSessionId) {
        await this.validateExistingSessionBinding(
          client,
          userId,
          fallbackClientSessionId,
        );

        await client.query(
          `UPDATE public.auth_session_bindings
           SET status = 'revoked', revoked_at = now()
           WHERE user_id = $1 AND client_session_id = $2`,
          [userId, fallbackClientSessionId],
        );
      } else if (verifiedJwtSessionId) {
        await client.query(
          `INSERT INTO public.auth_session_bindings (user_id, client_session_id, status, revoked_at, expires_at)
           VALUES ($1, $2, 'revoked', now(), now() + interval '7 days')
           ON CONFLICT (user_id, client_session_id)
           DO UPDATE SET status = 'revoked', revoked_at = now()`,
          [userId, verifiedJwtSessionId],
        );
      }
    });

    if (this.socketEvictor) {
      await this.socketEvictor.disconnectSessionSockets(userId, effectiveKey);
    }

    return { revokedSessionKey: effectiveKey };
  }

  async initiateGlobalRevocation(
    userId: string,
    callerAccessJwt: string,
  ): Promise<GlobalRevocationResult> {
    let stage1State: {
      operationId: string;
      fencingToken: number;
      stage: 'pending_ws' | 'pending_supabase' | 'supabase_revoked';
      shouldDrive: boolean;
    };

    try {
      stage1State = await this.db.withTransaction(async (client) => {
        const current = await this.db.lockCanonicalUserForUpdate<{
          revocation_in_progress: boolean;
          revocation_operation_id: string | null;
          revocation_stage:
            | 'pending_ws'
            | 'pending_supabase'
            | 'supabase_revoked'
            | 'completed'
            | null;
          lease_fencing_token: string | number;
          lease_expires_at: string | null;
          last_error: string | null;
        }>(
          client,
          userId,
          'revocation_in_progress, revocation_operation_id::text, revocation_stage, lease_fencing_token, lease_expires_at::text, last_error',
        );

        if (!current) {
          throw new UnauthorizedException({
            code: 'UNAUTHORIZED',
            message: 'User account not initialized.',
          });
        }

        if (
          current.revocation_in_progress &&
          current.revocation_operation_id &&
          current.revocation_stage &&
          current.revocation_stage !== 'completed'
        ) {
          const leaseExpired =
            !current.lease_expires_at ||
            new Date(current.lease_expires_at).getTime() <= Date.now();
          const canRetryInline = current.last_error !== null || leaseExpired;

          if (!canRetryInline) {
            return {
              operationId: current.revocation_operation_id,
              fencingToken: Number(current.lease_fencing_token),
              stage: current.revocation_stage,
              shouldDrive: false,
            };
          }

          const nextFencing = Number(current.lease_fencing_token) + 1;
          const leaseExpires = new Date(
            Date.now() + LEASE_DURATION_SECONDS * 1000,
          ).toISOString();

          await client.query(
            `UPDATE public.users
             SET worker_id = $2,
                 lease_fencing_token = $3,
                 lease_expires_at = $4,
                 last_error = NULL
             WHERE id = $1`,
            [userId, this.workerId, nextFencing, leaseExpires],
          );

          return {
            operationId: current.revocation_operation_id,
            fencingToken: nextFencing,
            stage: current.revocation_stage,
            shouldDrive: true,
          };
        }

        const opId = randomUUID();
        const nextFencing = Number(current.lease_fencing_token) + 1;
        const leaseExpires = new Date(
          Date.now() + LEASE_DURATION_SECONDS * 1000,
        ).toISOString();

        await client.query(
          `UPDATE public.users
           SET revocation_in_progress = true,
               revocation_operation_id = $2,
               revocation_stage = 'pending_ws',
               worker_id = $3,
               lease_fencing_token = $4,
               lease_expires_at = $5,
               revocation_started_at = now(),
               revocation_attempts = 0,
               last_error = NULL
           WHERE id = $1`,
          [userId, opId, this.workerId, nextFencing, leaseExpires],
        );

        return {
          operationId: opId,
          fencingToken: nextFencing,
          stage: 'pending_ws',
          shouldDrive: true,
        };
      });
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      this.logger.error(
        `Stage 1 global revocation failed closed: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      throw new ServiceUnavailableException({
        code: 'SERVICE_UNAVAILABLE',
        message: 'Unable to persist revocation state safely.',
      });
    }

    if (!stage1State.shouldDrive) {
      return {
        operationId: stage1State.operationId,
        authRevocationStatus: 'pending',
      };
    }

    return this.driveRevocationStages(
      userId,
      stage1State.operationId,
      this.workerId,
      stage1State.fencingToken,
      stage1State.stage,
      callerAccessJwt,
    );
  }

  async recoverIncompleteRevocations(
    workerIdOverride?: string,
  ): Promise<number> {
    const workerId = workerIdOverride ?? this.workerId;
    let processed = 0;

    try {
      const claimedRows = await this.db.withTransaction(async (client) => {
        const candidates = await client.query<{ id: string }>(
          `SELECT id::text
           FROM public.users
           WHERE revocation_in_progress = true
             AND (lease_expires_at IS NULL OR lease_expires_at < now())
           FOR UPDATE SKIP LOCKED`,
        );

        const claimed: ClaimedRecoveryRow[] = [];
        for (const candidate of candidates.rows) {
          const leaseExpires = new Date(
            Date.now() + LEASE_DURATION_SECONDS * 1000,
          ).toISOString();
          const updated = await client.query<ClaimedRecoveryRow>(
            `UPDATE public.users
             SET worker_id = $2,
                 lease_fencing_token = lease_fencing_token + 1,
                 lease_expires_at = $3
             WHERE id = $1
               AND revocation_in_progress = true
               AND (lease_expires_at IS NULL OR lease_expires_at < now())
             RETURNING id::text,
                       revocation_operation_id::text,
                       revocation_stage,
                       lease_fencing_token::integer`,
            [candidate.id, workerId, leaseExpires],
          );
          if (updated.rows[0]) {
            claimed.push(updated.rows[0]);
          }
        }
        return claimed;
      });

      for (const row of claimedRows) {
        await this.driveRevocationStages(
          row.id,
          row.revocation_operation_id,
          workerId,
          Number(row.lease_fencing_token),
          row.revocation_stage,
          undefined,
        );
        processed += 1;
      }
    } catch (error) {
      this.logger.warn(
        `Revocation recovery sweep error: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }

    return processed;
  }

  private async driveRevocationStages(
    userId: string,
    operationId: string,
    workerId: string,
    fencingToken: number,
    initialStage: 'pending_ws' | 'pending_supabase' | 'supabase_revoked',
    callerAccessJwt: string | undefined,
  ): Promise<GlobalRevocationResult> {
    let stage:
      | 'pending_ws'
      | 'pending_supabase'
      | 'supabase_revoked'
      | 'completed' = initialStage;

    try {
      if (stage === 'pending_ws') {
        if (this.socketEvictor) {
          await this.socketEvictor.disconnectAllUserSockets(userId);
        }
        await this.db.query(
          `UPDATE public.auth_session_bindings
           SET status = 'revoked', revoked_at = now()
           WHERE user_id = $1 AND status = 'active'`,
          [userId],
        );

        const advanced = await this.advanceFencedStage(
          userId,
          operationId,
          workerId,
          fencingToken,
          'pending_supabase',
        );
        if (!advanced) {
          return { operationId, authRevocationStatus: 'pending' };
        }
        stage = 'pending_supabase';
      }

      let deferredUpstreamNote: string | null = null;
      if (stage === 'pending_supabase') {
        if (callerAccessJwt) {
          await this.supabaseAdmin.revokeGlobalSessions(callerAccessJwt);
        } else {
          // Headless post-restart recovery does not have a caller JWT, and Supabase
          // has no official signOutByUserId REST endpoint (direct DELETE FROM auth.sessions
          // is unsupported). Complete backend-authoritative revocation (tokens_valid_after,
          // auth_session_bindings, and WS eviction) and record the deferred upstream note.
          deferredUpstreamNote = 'SUPABASE_GLOBAL_SIGNOUT_DEFERRED_NO_JWT';
          this.logger.warn(
            `Completing backend-authoritative revocation for user ${userId} without caller JWT; upstream Supabase refresh revocation deferred.`,
          );
        }

        const advanced = await this.advanceFencedStage(
          userId,
          operationId,
          workerId,
          fencingToken,
          'supabase_revoked',
        );
        if (!advanced) {
          return { operationId, authRevocationStatus: 'pending' };
        }
        stage = 'supabase_revoked';
      }

      if (stage === 'supabase_revoked') {
        const finalized = await this.db.query<{ id: string }>(
          `UPDATE public.users
           SET tokens_valid_after = now(),
               revocation_stage = 'completed',
               revocation_in_progress = false,
               lease_expires_at = NULL,
               last_error = $5
           WHERE id = $1
             AND revocation_operation_id = $2
             AND worker_id = $3
             AND lease_fencing_token = $4
             AND revocation_stage = 'supabase_revoked'
             AND (lease_expires_at IS NULL OR lease_expires_at > now())
           RETURNING id::text`,
          [userId, operationId, workerId, fencingToken, deferredUpstreamNote],
        );
        if (finalized.rows.length === 0) {
          return { operationId, authRevocationStatus: 'pending' };
        }
        return { operationId, authRevocationStatus: 'completed' };
      }

      return { operationId, authRevocationStatus: 'pending' };
    } catch (error) {
      await this.recordStageFailure(
        userId,
        operationId,
        workerId,
        fencingToken,
        error instanceof Error ? error.message : 'Revocation stage failed',
      );
      return { operationId, authRevocationStatus: 'pending' };
    }
  }

  private async advanceFencedStage(
    userId: string,
    operationId: string,
    workerId: string,
    fencingToken: number,
    nextStage: 'pending_supabase' | 'supabase_revoked',
  ): Promise<boolean> {
    const res = await this.db.query<{ id: string }>(
      `UPDATE public.users
       SET revocation_stage = $5
       WHERE id = $1
         AND revocation_operation_id = $2
         AND worker_id = $3
         AND lease_fencing_token = $4
         AND (lease_expires_at IS NULL OR lease_expires_at > now())
       RETURNING id::text`,
      [userId, operationId, workerId, fencingToken, nextStage],
    );
    return res.rows.length === 1;
  }

  private async recordStageFailure(
    userId: string,
    operationId: string,
    workerId: string,
    fencingToken: number,
    errorMessage: string,
  ): Promise<void> {
    try {
      await this.db.query(
        `UPDATE public.users
         SET revocation_attempts = revocation_attempts + 1,
             last_error = $5,
             last_attempt_at = now()
         WHERE id = $1
           AND revocation_operation_id = $2
           AND worker_id = $3
           AND lease_fencing_token = $4`,
        [
          userId,
          operationId,
          workerId,
          fencingToken,
          errorMessage.slice(0, 500),
        ],
      );
    } catch (dbErr) {
      this.logger.warn(
        `Unable to record revocation attempt error: ${
          dbErr instanceof Error ? dbErr.message : 'unknown'
        }`,
      );
    }
  }
}
