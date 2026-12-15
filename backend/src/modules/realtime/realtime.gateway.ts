import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import { randomUUID } from 'node:crypto';
import type { Socket } from 'socket.io';
import { DatabaseService } from '../../database/database.service';
import { AuthRevocationService } from '../auth/auth-revocation.service';
import type { AuthenticatedUser, CanonicalUserAuthRow } from '../auth/auth.types';
import { JwtVerificationService } from '../auth/jwt-verification.service';
import { SessionRegistryService } from '../auth/session-registry.service';

interface SocketClientData {
  user?: AuthenticatedUser;
  sessionKey?: string;
}

/**
 * Authenticated Socket.IO gateway foundation (/ws namespace).
 * Validates JWT, account status, revocation boundary, and session binding
 * on handshake, and re-verifies account status on commands.
 */
@WebSocketGateway({
  namespace: '/ws',
  maxHttpBufferSize: 16 * 1024,
  cors: {
    origin: (
      requestOrigin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (!requestOrigin) {
        callback(null, true);
        return;
      }
      const allowedOrigins = (process.env.CORS_ORIGINS ?? '')
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
      if (allowedOrigins.includes(requestOrigin)) {
        callback(null, true);
      } else {
        callback(new Error('Origin not allowed by WebSocket CORS'), false);
      }
    },
    credentials: true,
  },
})
export class RealtimeGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(RealtimeGateway.name);

  constructor(
    private readonly jwtVerificationService: JwtVerificationService,
    private readonly db: DatabaseService,
    private readonly revocationService: AuthRevocationService,
    private readonly sessionRegistry: SessionRegistryService,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    try {
      const token = this.extractToken(client);
      if (!token) {
        this.rejectConnection(client, 'UNAUTHORIZED', 'Missing handshake token.');
        return;
      }

      const authUser = await this.jwtVerificationService.verifyAccessToken(token);

      const clientSessionId =
        typeof client.handshake.auth?.clientSessionId === 'string'
          ? client.handshake.auth.clientSessionId
          : undefined;

      await this.verifyActiveAccountInDb(authUser, undefined);

      if (!authUser.sessionId && clientSessionId) {
        await this.db.withTransaction(async (tx) => {
          await this.revocationService.registerOrValidateSessionBinding(
            tx,
            authUser.userId,
            clientSessionId,
          );
        });
      }

      await this.revocationService.assertSessionNotLoggedOut(
        authUser.userId,
        authUser.sessionId,
        clientSessionId,
      );

      const sessionKey =
        authUser.sessionId ?? clientSessionId ?? `ephemeral_${client.id}`;
      const registered = this.sessionRegistry.registerSocket(
        client,
        authUser.userId,
        sessionKey,
      );
      if (!registered.allowed) {
        this.rejectConnection(
          client,
          'RATE_LIMIT_EXCEEDED',
          registered.reason ?? 'Too many concurrent connections.',
        );
        return;
      }

      const data = client.data as SocketClientData;
      data.user = authUser;
      data.sessionKey = sessionKey;

      await client.join(`user:${authUser.userId}`);
    } catch (error) {
      const code = this.extractErrorCode(error, 'UNAUTHORIZED');
      const message =
        error instanceof Error ? error.message : 'Handshake authentication failed.';
      this.rejectConnection(client, code, message);
    }
  }

  handleDisconnect(client: Socket): void {
    this.sessionRegistry.unregisterSocket(client.id);
  }

  @SubscribeMessage('system:ping')
  async handlePing(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
  ) {
    const data = client.data as SocketClientData;
    const authUser = data.user;
    if (!authUser) {
      return {
        ok: false,
        error: { code: 'UNAUTHORIZED', message: 'Unauthenticated socket.' },
      };
    }

    try {
      await this.verifyActiveAccountInDb(
        authUser,
        authUser.sessionId
          ? undefined
          : data.sessionKey?.startsWith('ephemeral_')
            ? undefined
            : data.sessionKey,
      );
    } catch (error) {
      const code = this.extractErrorCode(error, 'UNAUTHORIZED');
      await this.sessionRegistry.disconnectAllUserSockets(authUser.userId);
      return {
        ok: false,
        error: { code, message: 'Session is no longer active.' },
      };
    }

    return {
      ok: true,
      data: {
        event: 'system:pong',
        userId: authUser.userId,
        echo: typeof body === 'object' && body !== null ? body : {},
      },
      meta: {
        timestamp: new Date().toISOString(),
        correlationId: randomUUID(),
      },
    };
  }

  private async verifyActiveAccountInDb(
    authUser: AuthenticatedUser,
    clientSessionId: string | undefined,
  ): Promise<void> {
    const res = await this.db.queryFailClosed<CanonicalUserAuthRow>(
      `SELECT status,
              deleted_at::text,
              revocation_in_progress,
              FLOOR(EXTRACT(EPOCH FROM tokens_valid_after))::bigint AS tokens_valid_after_epoch
       FROM public.users
       WHERE id = $1`,
      [authUser.userId],
    );

    if (res.rows.length === 0) {
      throw Object.assign(new Error('Profile not synced.'), {
        code: 'PROFILE_NOT_SYNCED',
      });
    }

    const row = res.rows[0]!;
    if (row.tokens_valid_after_epoch !== null) {
      row.tokens_valid_after_epoch = Number(row.tokens_valid_after_epoch);
    }

    this.revocationService.assertTokenNotRevoked(row, authUser.iat);

    if (row.deleted_at !== null || row.status !== 'active') {
      throw Object.assign(new Error('Account is not active.'), {
        code: row.status === 'banned' ? 'ACCOUNT_BANNED' : 'ACCOUNT_SUSPENDED',
      });
    }

    if (clientSessionId !== undefined || authUser.sessionId) {
      await this.revocationService.assertSessionNotLoggedOut(
        authUser.userId,
        authUser.sessionId,
        clientSessionId,
      );
    }
  }

  private extractToken(client: Socket): string | undefined {
    const authPayloadToken = client.handshake.auth?.token;
    if (typeof authPayloadToken === 'string' && authPayloadToken.trim()) {
      return authPayloadToken.startsWith('Bearer ')
        ? authPayloadToken.slice('Bearer '.length).trim()
        : authPayloadToken.trim();
    }

    const headerAuth = client.handshake.headers?.authorization;
    if (typeof headerAuth === 'string' && headerAuth.startsWith('Bearer ')) {
      return headerAuth.slice('Bearer '.length).trim();
    }

    return undefined;
  }

  private extractErrorCode(error: unknown, fallback: string): string {
    if (typeof error === 'object' && error !== null) {
      const response = (error as { getResponse?: () => unknown }).getResponse?.();
      if (
        typeof response === 'object' &&
        response !== null &&
        typeof (response as { code?: unknown }).code === 'string'
      ) {
        return (response as { code: string }).code;
      }
      if (typeof (error as { code?: unknown }).code === 'string') {
        return (error as { code: string }).code;
      }
    }
    return fallback;
  }

  private rejectConnection(client: Socket, code: string, message: string): void {
    this.logger.warn(`Rejected WS handshake (${code}): ${message}`);
    client.emit('system:error', {
      event: 'system:error',
      data: { code, message },
      meta: { timestamp: new Date().toISOString() },
    });
    const timer = setTimeout(() => {
      client.disconnect(true);
    }, 25);
    timer.unref();
  }
}
