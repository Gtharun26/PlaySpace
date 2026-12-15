import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { DatabaseService } from '../../../database/database.service';
import { AuthRevocationService } from '../auth-revocation.service';
import type { AuthenticatedUser, CanonicalUserAuthRow } from '../auth.types';
import {
  ALLOW_DURING_REVOCATION_KEY,
  IS_PUBLIC_KEY,
  SKIP_ACCOUNT_STATUS_KEY,
} from '../decorators/auth.decorators';

const SAFE_CLIENT_SESSION_ID_REGEX = /^[a-zA-Z0-9._-]{16,128}$/;

/**
 * Second guard in the pipeline: checks authoritative PostgreSQL user status
 * (`active`, `suspended`, `banned`, soft deletion), global revocation boundaries
 * (`revocation_in_progress`, `iat <= tokens_valid_after_epoch`), and single-session
 * logout revocation (`session_id` or fallback `x-client-session-id`), failing
 * closed with 503 if PostgreSQL is unreachable.
 */
@Injectable()
export class AccountStatusGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: DatabaseService,
    private readonly revocationService: AuthRevocationService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const skipStatus = this.reflector.getAllAndOverride<boolean>(
      SKIP_ACCOUNT_STATUS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (skipStatus) {
      return true;
    }

    const allowDuringRevocation = this.reflector.getAllAndOverride<boolean>(
      ALLOW_DURING_REVOCATION_KEY,
      [context.getHandler(), context.getClass()],
    );

    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();
    const user = request.user;
    if (!user) {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'Authenticated user context missing.',
      });
    }

    const result = await this.db.queryFailClosed<CanonicalUserAuthRow>(
      `SELECT id::text,
              username,
              display_name,
              avatar_url,
              status,
              suspended_until::text,
              deleted_at::text,
              revocation_in_progress,
              revocation_operation_id::text,
              revocation_stage,
              FLOOR(EXTRACT(EPOCH FROM tokens_valid_after))::bigint AS tokens_valid_after_epoch,
              livekit_eviction_status
       FROM public.users
       WHERE id = $1`,
      [user.userId],
    );

    if (result.rows.length === 0) {
      throw new ForbiddenException({
        code: 'PROFILE_NOT_SYNCED',
        message: 'Account profile must be initialized via POST /api/v1/auth/sync.',
      });
    }

    const row = result.rows[0]!;
    if (row.tokens_valid_after_epoch !== null) {
      row.tokens_valid_after_epoch = Number(row.tokens_valid_after_epoch);
    }

    this.revocationService.assertTokenNotRevoked(
      row,
      user.iat,
      Boolean(allowDuringRevocation),
    );

    if (row.deleted_at !== null) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_ACTION',
        message: 'Account has been deactivated.',
      });
    }

    if (row.status === 'banned') {
      throw new ForbiddenException({
        code: 'ACCOUNT_BANNED',
        message: 'Account is permanently banned.',
      });
    }

    if (row.status === 'suspended') {
      throw new ForbiddenException({
        code: 'ACCOUNT_SUSPENDED',
        message: 'Account is temporarily suspended.',
      });
    }

    const rawHeaderSessionId = request.header('x-client-session-id')?.trim();
    if (
      rawHeaderSessionId !== undefined &&
      rawHeaderSessionId.length > 0 &&
      !SAFE_CLIENT_SESSION_ID_REGEX.test(rawHeaderSessionId)
    ) {
      throw new ForbiddenException({
        code: 'INVALID_SESSION_BINDING',
        message: 'Invalid x-client-session-id format.',
      });
    }

    const clientSessionId =
      rawHeaderSessionId && rawHeaderSessionId.length > 0
        ? rawHeaderSessionId
        : undefined;

    if (!allowDuringRevocation) {
      await this.revocationService.assertSessionNotLoggedOut(
        user.userId,
        user.sessionId,
        clientSessionId,
      );
    }

    user.clientSessionId = clientSessionId;
    user.accountStatus = row.status;
    return true;
  }
}
