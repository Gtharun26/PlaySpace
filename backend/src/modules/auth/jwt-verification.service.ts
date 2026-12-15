import {
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createRemoteJWKSet,
  errors as joseErrors,
  jwtVerify,
  type JWTVerifyGetKey,
  type JWTPayload,
} from 'jose';
import type { EnvConfig } from '../../config/env.schema';
import type { AssuranceLevel, AuthenticatedUser } from './auth.types';

export const JWT_KEY_RESOLVER = Symbol('JWT_KEY_RESOLVER');

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_JWT_ALGORITHMS = ['RS256', 'ES256'];
const CLOCK_TOLERANCE_SECONDS = 5;
const FRESH_AUTH_WINDOW_SECONDS = 300;

interface AmrEntry {
  method?: unknown;
  timestamp?: unknown;
}

/**
 * Verifies Supabase Auth JWT access tokens using published JWKS keys,
 * strict algorithm allowlists, issuer/audience checks, and numeric iat validation.
 */
@Injectable()
export class JwtVerificationService {
  private readonly keyResolver: JWTVerifyGetKey;
  private readonly expectedIssuer: string;
  private readonly expectedAudience: string;

  constructor(
    private readonly configService: ConfigService<EnvConfig, true>,
    @Optional() @Inject(JWT_KEY_RESOLVER) injectedResolver?: JWTVerifyGetKey,
  ) {
    this.expectedIssuer = this.configService.get('SUPABASE_JWT_ISSUER', {
      infer: true,
    });
    this.expectedAudience = this.configService.get('SUPABASE_JWT_AUDIENCE', {
      infer: true,
    });

    if (injectedResolver) {
      this.keyResolver = injectedResolver;
    } else {
      const jwksUrl = new URL(
        this.configService.get('SUPABASE_JWKS_URL', { infer: true }),
      );
      this.keyResolver = createRemoteJWKSet(jwksUrl, {
        cacheMaxAge: 300_000,
        cooldownDuration: 15_000,
        timeoutDuration: 5_000,
      });
    }
  }

  async verifyAccessToken(token: string): Promise<AuthenticatedUser> {
    if (!token || typeof token !== 'string' || token.trim().length === 0) {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'Missing authentication token.',
      });
    }

    let payload: JWTPayload;
    try {
      const verified = await jwtVerify(token, this.keyResolver, {
        issuer: this.expectedIssuer,
        audience: this.expectedAudience,
        algorithms: ALLOWED_JWT_ALGORITHMS,
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        requiredClaims: ['sub', 'exp', 'iat'],
      });
      payload = verified.payload;
    } catch (error) {
      if (
        error instanceof joseErrors.JWTExpired ||
        (typeof error === 'object' &&
          error !== null &&
          (error as { code?: string }).code === 'ERR_JWT_EXPIRED')
      ) {
        throw new UnauthorizedException({
          code: 'TOKEN_EXPIRED',
          message: 'Access token has expired.',
        });
      }
      throw new UnauthorizedException({
        code: 'INVALID_TOKEN',
        message: 'Access token is invalid or unverifiable.',
      });
    }

    if (
      typeof payload.sub !== 'string' ||
      !UUID_REGEX.test(payload.sub) ||
      typeof payload.iat !== 'number' ||
      !Number.isFinite(payload.iat)
    ) {
      throw new UnauthorizedException({
        code: 'INVALID_TOKEN',
        message: 'Access token is missing required valid subject or iat claims.',
      });
    }

    const aal: AssuranceLevel = payload.aal === 'aal2' ? 'aal2' : 'aal1';
    const sessionId =
      typeof payload.session_id === 'string' && payload.session_id.length > 0
        ? payload.session_id
        : undefined;
    const email = typeof payload.email === 'string' ? payload.email : undefined;

    return {
      userId: payload.sub,
      email,
      aal,
      sessionId,
      iat: Math.floor(payload.iat),
      rawToken: token,
      roles: [],
      hasRecentAuthClaim: this.evaluateRecentAuthClaim(payload),
    };
  }

  private evaluateRecentAuthClaim(payload: JWTPayload): boolean {
    const nowEpoch = Math.floor(Date.now() / 1000);

    const authTime = (payload as Record<string, unknown>).auth_time;
    if (
      typeof authTime === 'number' &&
      Number.isFinite(authTime) &&
      nowEpoch - authTime <= FRESH_AUTH_WINDOW_SECONDS &&
      authTime <= nowEpoch + CLOCK_TOLERANCE_SECONDS
    ) {
      return true;
    }

    const amr = (payload as Record<string, unknown>).amr;
    if (Array.isArray(amr)) {
      for (const item of amr) {
        if (typeof item === 'object' && item !== null) {
          const entry = item as AmrEntry;
          if (
            typeof entry.timestamp === 'number' &&
            Number.isFinite(entry.timestamp) &&
            nowEpoch - entry.timestamp <= FRESH_AUTH_WINDOW_SECONDS &&
            entry.timestamp <= nowEpoch + CLOCK_TOLERANCE_SECONDS
          ) {
            return true;
          }
        }
      }
    }

    return false;
  }
}
