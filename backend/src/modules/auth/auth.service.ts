import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import type {
  AuthenticatedUser,
  CanonicalUserAuthRow,
  RoleName,
} from './auth.types';
import {
  AuthRevocationService,
  type GlobalRevocationResult,
} from './auth-revocation.service';
import type { LogoutDto, SyncAuthDto } from './dto/auth.dto';
import { SupabaseAdminService } from './supabase-admin.service';

export interface SyncedUserProfile {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  status: 'active';
  roles: RoleName[];
}

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly supabaseAdmin: SupabaseAdminService,
    private readonly revocationService: AuthRevocationService,
  ) {}

  /**
   * Bootstrap profile synchronization for authenticated users.
   * Verifies server-side email_confirmed_at before creating users,
   * user_preferences, and default 'player' role. Never assigns admin roles.
   */
  async syncProfile(
    authUser: AuthenticatedUser,
    dto: SyncAuthDto,
    headerClientSessionId?: string,
  ): Promise<SyncedUserProfile> {
    const confirmedAt = await this.supabaseAdmin.getEmailConfirmedAt(
      authUser.userId,
    );
    if (!confirmedAt) {
      throw new ForbiddenException({
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Email address must be confirmed before initializing profile.',
      });
    }

    const effectiveClientSessionId =
      dto.clientSessionId ?? headerClientSessionId;
    if (
      !authUser.sessionId &&
      (!effectiveClientSessionId ||
        !/^[a-zA-Z0-9._-]{16,128}$/.test(effectiveClientSessionId))
    ) {
      throw new ForbiddenException({
        code: 'INVALID_SESSION_BINDING',
        message: 'A session identifier is required to sync a profile.',
      });
    }

    try {
      return await this.db.withTransaction(async (client) => {
        const existingRes = await client.query<CanonicalUserAuthRow>(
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
           WHERE id = $1
           FOR SHARE`,
          [authUser.userId],
        );

        let userRow = existingRes.rows[0];

        if (!userRow) {
          const fallbackHandle = `player_${authUser.userId
            .replace(/-/g, '')
            .slice(0, 12)}`;
          const username = dto.username ?? fallbackHandle;
          const displayName = dto.displayName?.trim() || username;

          await client.query(
            `INSERT INTO public.users (id, username, display_name)
             VALUES ($1, $2, $3)
             ON CONFLICT (id) DO NOTHING`,
            [authUser.userId, username, displayName],
          );

          await client.query(
            `INSERT INTO public.user_preferences (user_id)
             VALUES ($1)
             ON CONFLICT (user_id) DO NOTHING`,
            [authUser.userId],
          );

          await client.query(
            `INSERT INTO public.user_roles (user_id, role_id)
             VALUES ($1, 1)
             ON CONFLICT (user_id, role_id) DO NOTHING`,
            [authUser.userId],
          );

          const createdRes = await client.query<CanonicalUserAuthRow>(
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
             WHERE id = $1
             FOR SHARE`,
            [authUser.userId],
          );
          userRow = createdRes.rows[0]!;
          if (!authUser.sessionId && effectiveClientSessionId) {
            await this.revocationService.registerOrValidateSessionBinding(
              client,
              authUser.userId,
              effectiveClientSessionId,
            );
          }

          await this.revocationService.assertSessionNotLoggedOut(
            authUser.userId,
            authUser.sessionId,
            effectiveClientSessionId,
          );
        } else {
          if (userRow.tokens_valid_after_epoch !== null) {
            userRow.tokens_valid_after_epoch = Number(
              userRow.tokens_valid_after_epoch,
            );
          }

          this.revocationService.assertTokenNotRevoked(userRow, authUser.iat);

          if (userRow.deleted_at !== null) {
            throw new ForbiddenException({
              code: 'FORBIDDEN_ACTION',
              message: 'Account has been deactivated.',
            });
          }
          if (userRow.status === 'banned') {
            throw new ForbiddenException({
              code: 'ACCOUNT_BANNED',
              message: 'Account is permanently banned.',
            });
          }
          if (userRow.status === 'suspended') {
            throw new ForbiddenException({
              code: 'ACCOUNT_SUSPENDED',
              message: 'Account is temporarily suspended.',
            });
          }

          if (!authUser.sessionId && effectiveClientSessionId) {
            await this.revocationService.registerOrValidateSessionBinding(
              client,
              authUser.userId,
              effectiveClientSessionId,
            );
          }

          await this.revocationService.assertSessionNotLoggedOut(
            authUser.userId,
            authUser.sessionId,
            effectiveClientSessionId,
          );
        }

        const rolesRes = await client.query<{ name: RoleName }>(
          `SELECT r.name
           FROM public.user_roles ur
           JOIN public.roles r ON r.id = ur.role_id
           WHERE ur.user_id = $1
           ORDER BY r.id`,
          [authUser.userId],
        );

        return {
          id: userRow.id,
          username: userRow.username,
          displayName: userRow.display_name,
          avatarUrl: userRow.avatar_url,
          status: 'active',
          roles: rolesRes.rows.map((r) => r.name),
        };
      });
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        (error as { code?: string }).code === '23505'
      ) {
        throw new ConflictException({
          code: 'USERNAME_TAKEN',
          message: 'Username is already in use.',
        });
      }
      throw error;
    }
  }

  async logoutCurrentSession(
    authUser: AuthenticatedUser,
    dto: LogoutDto,
  ): Promise<{ revokedSessionKey: string }> {
    return this.revocationService.logoutSingleSession(
      authUser.userId,
      authUser.sessionId,
      dto.clientSessionId,
    );
  }

  async logoutAllSessions(
    authUser: AuthenticatedUser,
  ): Promise<GlobalRevocationResult> {
    return this.revocationService.initiateGlobalRevocation(
      authUser.userId,
      authUser.rawToken,
    );
  }
}
