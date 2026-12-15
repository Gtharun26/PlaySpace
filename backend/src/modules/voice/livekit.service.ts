import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';
import type { EnvConfig } from '../../config/env.schema';

const DEFAULT_VOICE_TOKEN_TTL_SECONDS = 300;

/**
 * Trusted server-only LiveKit helper for minting short-lived room-scoped
 * access tokens and invoking server-side participant eviction.
 */
@Injectable()
export class LivekitService {
  private readonly livekitUrl: string;
  private readonly apiKey: string;
  private readonly apiSecret: string;
  private readonly roomClient: RoomServiceClient;

  constructor(private readonly configService: ConfigService<EnvConfig, true>) {
    this.livekitUrl = this.configService.get('LIVEKIT_URL', { infer: true });
    this.apiKey = this.configService.get('LIVEKIT_API_KEY', { infer: true });
    this.apiSecret = this.configService.get('LIVEKIT_API_SECRET', {
      infer: true,
    });

    const httpHost = this.livekitUrl
      .replace(/^wss:\/\//i, 'https://')
      .replace(/^ws:\/\//i, 'http://');
    this.roomClient = new RoomServiceClient(
      httpHost,
      this.apiKey,
      this.apiSecret,
    );
  }

  getPublicLivekitUrl(): string {
    return this.livekitUrl;
  }

  async createRoomVoiceToken(params: {
    roomId: string;
    userId: string;
    ttlSeconds?: number;
  }): Promise<{ token: string; expiresInSeconds: number; livekitUrl: string }> {
    const ttlSeconds = params.ttlSeconds ?? DEFAULT_VOICE_TOKEN_TTL_SECONDS;
    const token = new AccessToken(this.apiKey, this.apiSecret, {
      identity: params.userId,
      ttl: ttlSeconds,
    });
    token.addGrant({
      roomJoin: true,
      room: params.roomId,
      canPublish: true,
      canSubscribe: true,
    });

    return {
      token: await token.toJwt(),
      expiresInSeconds: ttlSeconds,
      livekitUrl: this.livekitUrl,
    };
  }

  async removeParticipant(roomId: string, userId: string): Promise<void> {
    try {
      await this.roomClient.removeParticipant(roomId, userId);
    } catch (error) {
      throw new ServiceUnavailableException({
        code: 'SERVICE_UNAVAILABLE',
        message: `LiveKit participant eviction failed: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      });
    }
  }
}
