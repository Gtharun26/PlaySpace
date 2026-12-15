import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { AuthRevocationService } from '../auth/auth-revocation.service';
import type {
  AuthenticatedUser,
  CanonicalUserAuthRow,
  RoleName,
} from '../auth/auth.types';
import type {
  UpdatePreferencesDto,
  UpdateProfileDto,
} from './dto/users.dto';

export interface UserProfileView {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  status: 'active' | 'suspended' | 'banned';
  roles: RoleName[];
  createdAt: string;
}

export interface UserPreferencesView {
  userId: string;
  notifyFriendRequests: boolean;
  notifyRoomInvites: boolean;
  notifyDirectMessages: boolean;
  privacyAllowDmFrom: 'everyone' | 'friends' | 'none';
  audioInputMutedDefault: boolean;
  uiTheme: string;
  updatedAt: string;
}

@Injectable()
export class UsersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly revocationService: AuthRevocationService,
  ) {}

  async getMyProfile(authUser: AuthenticatedUser): Promise<UserProfileView> {
    const res = await this.db.query<{
      id: string;
      username: string;
      display_name: string;
      avatar_url: string | null;
      status: 'active' | 'suspended' | 'banned';
      created_at: string;
    }>(
      `SELECT id::text, username, display_name, avatar_url, status, created_at::text
       FROM public.users
       WHERE id = $1 AND deleted_at IS NULL`,
      [authUser.userId],
    );

    const row = res.rows[0];
    if (!row) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'User profile not found.',
      });
    }

    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      avatarUrl: row.avatar_url,
      status: row.status,
      roles: authUser.roles,
      createdAt: row.created_at,
    };
  }

  async updateMyProfile(
    authUser: AuthenticatedUser,
    dto: UpdateProfileDto,
  ): Promise<UserProfileView> {
    try {
      return await this.db.withTransaction(async (client) => {
        const lockRes = await client.query<
          CanonicalUserAuthRow & { created_at: string }
        >(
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
                  livekit_eviction_status,
                  created_at::text
           FROM public.users
           WHERE id = $1
           FOR SHARE`,
          [authUser.userId],
        );

        const row = lockRes.rows[0];
        if (!row) {
          throw new NotFoundException({
            code: 'RESOURCE_NOT_FOUND',
            message: 'User profile not found.',
          });
        }

        if (row.tokens_valid_after_epoch !== null) {
          row.tokens_valid_after_epoch = Number(row.tokens_valid_after_epoch);
        }

        this.revocationService.assertTokenNotRevoked(row, authUser.iat);

        if (row.deleted_at !== null || row.status !== 'active') {
          throw new ForbiddenException({
            code: 'FORBIDDEN_ACTION',
            message: 'Account cannot be modified in its current state.',
          });
        }

        const nextUsername = dto.username ?? row.username;
        const nextDisplayName = dto.displayName?.trim() || row.display_name;

        const updatedRes = await client.query<{
          id: string;
          username: string;
          display_name: string;
          avatar_url: string | null;
          status: 'active' | 'suspended' | 'banned';
          created_at: string;
        }>(
          `UPDATE public.users
           SET username = $2, display_name = $3
           WHERE id = $1
           RETURNING id::text, username, display_name, avatar_url, status, created_at::text`,
          [authUser.userId, nextUsername, nextDisplayName],
        );

        const updated = updatedRes.rows[0]!;
        return {
          id: updated.id,
          username: updated.username,
          displayName: updated.display_name,
          avatarUrl: updated.avatar_url,
          status: updated.status,
          roles: authUser.roles,
          createdAt: updated.created_at,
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

  async getMyPreferences(
    authUser: AuthenticatedUser,
  ): Promise<UserPreferencesView> {
    const res = await this.db.query<{
      user_id: string;
      notify_friend_requests: boolean;
      notify_room_invites: boolean;
      notify_direct_messages: boolean;
      privacy_allow_dm_from: 'everyone' | 'friends' | 'none';
      audio_input_muted_default: boolean;
      ui_theme: string;
      updated_at: string;
    }>(
      `SELECT user_id::text,
              notify_friend_requests,
              notify_room_invites,
              notify_direct_messages,
              privacy_allow_dm_from,
              audio_input_muted_default,
              ui_theme,
              updated_at::text
       FROM public.user_preferences
       WHERE user_id = $1`,
      [authUser.userId],
    );

    const row = res.rows[0];
    if (!row) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'User preferences not found.',
      });
    }

    return {
      userId: row.user_id,
      notifyFriendRequests: row.notify_friend_requests,
      notifyRoomInvites: row.notify_room_invites,
      notifyDirectMessages: row.notify_direct_messages,
      privacyAllowDmFrom: row.privacy_allow_dm_from,
      audioInputMutedDefault: row.audio_input_muted_default,
      uiTheme: row.ui_theme,
      updatedAt: row.updated_at,
    };
  }

  async updateMyPreferences(
    authUser: AuthenticatedUser,
    dto: UpdatePreferencesDto,
  ): Promise<UserPreferencesView> {
    return this.db.withTransaction(async (client) => {
      const lockRes = await client.query<CanonicalUserAuthRow>(
        `SELECT status,
                deleted_at::text,
                revocation_in_progress,
                FLOOR(EXTRACT(EPOCH FROM tokens_valid_after))::bigint AS tokens_valid_after_epoch
         FROM public.users
         WHERE id = $1
         FOR SHARE`,
        [authUser.userId],
      );

      const userRow = lockRes.rows[0];
      if (!userRow) {
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'User not found.',
        });
      }
      if (userRow.tokens_valid_after_epoch !== null) {
        userRow.tokens_valid_after_epoch = Number(
          userRow.tokens_valid_after_epoch,
        );
      }

      this.revocationService.assertTokenNotRevoked(userRow, authUser.iat);

      if (userRow.deleted_at !== null || userRow.status !== 'active') {
        throw new ForbiddenException({
          code: 'FORBIDDEN_ACTION',
          message: 'Account cannot modify preferences in its current state.',
        });
      }

      const current = await this.getMyPreferencesInTx(client, authUser.userId);
      const updated = await client.query<{
        user_id: string;
        notify_friend_requests: boolean;
        notify_room_invites: boolean;
        notify_direct_messages: boolean;
        privacy_allow_dm_from: 'everyone' | 'friends' | 'none';
        audio_input_muted_default: boolean;
        ui_theme: string;
        updated_at: string;
      }>(
        `UPDATE public.user_preferences
         SET notify_friend_requests = $2,
             notify_room_invites = $3,
             notify_direct_messages = $4,
             privacy_allow_dm_from = $5,
             audio_input_muted_default = $6,
             ui_theme = $7
         WHERE user_id = $1
         RETURNING user_id::text,
                   notify_friend_requests,
                   notify_room_invites,
                   notify_direct_messages,
                   privacy_allow_dm_from,
                   audio_input_muted_default,
                   ui_theme,
                   updated_at::text`,
        [
          authUser.userId,
          dto.notifyFriendRequests ?? current.notifyFriendRequests,
          dto.notifyRoomInvites ?? current.notifyRoomInvites,
          dto.notifyDirectMessages ?? current.notifyDirectMessages,
          dto.privacyAllowDmFrom ?? current.privacyAllowDmFrom,
          dto.audioInputMutedDefault ?? current.audioInputMutedDefault,
          dto.uiTheme ?? current.uiTheme,
        ],
      );

      const row = updated.rows[0]!;
      return {
        userId: row.user_id,
        notifyFriendRequests: row.notify_friend_requests,
        notifyRoomInvites: row.notify_room_invites,
        notifyDirectMessages: row.notify_direct_messages,
        privacyAllowDmFrom: row.privacy_allow_dm_from,
        audioInputMutedDefault: row.audio_input_muted_default,
        uiTheme: row.ui_theme,
        updatedAt: row.updated_at,
      };
    });
  }

  private async getMyPreferencesInTx(
    client: { query: DatabaseService['query'] },
    userId: string,
  ): Promise<UserPreferencesView> {
    const res = await client.query<{
      user_id: string;
      notify_friend_requests: boolean;
      notify_room_invites: boolean;
      notify_direct_messages: boolean;
      privacy_allow_dm_from: 'everyone' | 'friends' | 'none';
      audio_input_muted_default: boolean;
      ui_theme: string;
      updated_at: string;
    }>(
      `SELECT user_id::text,
              notify_friend_requests,
              notify_room_invites,
              notify_direct_messages,
              privacy_allow_dm_from,
              audio_input_muted_default,
              ui_theme,
              updated_at::text
       FROM public.user_preferences
       WHERE user_id = $1`,
      [userId],
    );

    const row = res.rows[0];
    if (!row) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'User preferences not found.',
      });
    }

    return {
      userId: row.user_id,
      notifyFriendRequests: row.notify_friend_requests,
      notifyRoomInvites: row.notify_room_invites,
      notifyDirectMessages: row.notify_direct_messages,
      privacyAllowDmFrom: row.privacy_allow_dm_from,
      audioInputMutedDefault: row.audio_input_muted_default,
      uiTheme: row.ui_theme,
      updatedAt: row.updated_at,
    };
  }
}
