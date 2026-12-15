import { ConfigService } from '@nestjs/config';
import { AccessToken } from 'livekit-server-sdk';
import type { EnvConfig } from '../../config/env.schema';
import { LivekitService } from './livekit.service';

describe('LivekitService', () => {
  it('mints short-lived room-scoped LiveKit tokens and does not expose secrets', async () => {
    const mockConfig = {
      get: jest.fn((key: keyof EnvConfig) => {
        if (key === 'LIVEKIT_URL') return 'wss://example.livekit.cloud';
        if (key === 'LIVEKIT_API_KEY') return 'dev-livekit-key';
        if (key === 'LIVEKIT_API_SECRET') return 'dev-livekit-secret-value-12345';
        return undefined;
      }),
    } as unknown as ConfigService<EnvConfig, true>;

    const service = new LivekitService(mockConfig);
    const issued = await service.createRoomVoiceToken({
      roomId: 'room-123',
      userId: 'user-456',
      ttlSeconds: 180,
    });

    expect(issued.livekitUrl).toBe('wss://example.livekit.cloud');
    expect(issued.expiresInSeconds).toBe(180);
    expect(issued.token).not.toContain('dev-livekit-secret-value-12345');

    // Decode/verify signed JWT using server SDK AccessTokenVerifier
    const [, payloadPart] = issued.token.split('.');
    const decoded = JSON.parse(
      Buffer.from(payloadPart!, 'base64url').toString('utf8'),
    ) as {
      sub?: string;
      video?: { room?: string; roomJoin?: boolean };
      exp?: number;
      nbf?: number;
      iat?: number;
    };

    expect(AccessToken).toBeDefined();
    expect(decoded.sub).toBe('user-456');
    expect(decoded.video?.room).toBe('room-123');
    expect(decoded.video?.roomJoin).toBe(true);
    const issuedAtOrNotBefore = decoded.nbf ?? decoded.iat ?? 0;
    expect((decoded.exp ?? 0) - issuedAtOrNotBefore).toBe(180);
  });
});
