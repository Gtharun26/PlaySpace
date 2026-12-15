import {
  BadGatewayException,
  GatewayTimeoutException,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { EnvConfig } from '../../config/env.schema';

export interface SupabaseAuthGateway {
  getEmailConfirmedAt(userId: string): Promise<string | null>;
  revokeGlobalSessions(accessJwt: string): Promise<void>;
}

export const SUPABASE_AUTH_GATEWAY = Symbol('SUPABASE_AUTH_GATEWAY');

/**
 * Trusted server-only wrapper around Supabase Auth Admin APIs using
 * SUPABASE_SERVICE_ROLE_KEY (which remains strictly backend-only).
 */
@Injectable()
export class SupabaseAdminService implements SupabaseAuthGateway {
  private readonly logger = new Logger(SupabaseAdminService.name);
  private readonly client?: SupabaseClient;
  private readonly overrideGateway?: SupabaseAuthGateway;

  constructor(
    private readonly configService: ConfigService<EnvConfig, true>,
    @Optional()
    @Inject(SUPABASE_AUTH_GATEWAY)
    injectedGateway?: SupabaseAuthGateway,
  ) {
    if (injectedGateway) {
      this.overrideGateway = injectedGateway;
      return;
    }

    const supabaseUrl = this.configService.get('SUPABASE_URL', { infer: true });
    const serviceRoleKey = this.configService.get('SUPABASE_SERVICE_ROLE_KEY', {
      infer: true,
    });
    this.client = createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }

  async getEmailConfirmedAt(userId: string): Promise<string | null> {
    if (this.overrideGateway) {
      return this.overrideGateway.getEmailConfirmedAt(userId);
    }

    try {
      const { data, error } = await this.client!.auth.admin.getUserById(userId);
      if (error) {
        this.logger.warn(
          `Supabase Auth getUserById failed with status ${error.status ?? 'unknown'}`,
        );
        throw new BadGatewayException({
          code: 'BAD_GATEWAY',
          message: 'Failed to verify user identity record with auth provider.',
        });
      }
      return data.user?.email_confirmed_at ?? null;
    } catch (error) {
      if (error instanceof BadGatewayException) {
        throw error;
      }
      this.mapUpstreamError(error, 'getUserById');
    }
  }

  async revokeGlobalSessions(accessJwt: string): Promise<void> {
    if (this.overrideGateway) {
      return this.overrideGateway.revokeGlobalSessions(accessJwt);
    }

    try {
      const { error } = await this.client!.auth.admin.signOut(
        accessJwt,
        'global',
      );
      if (error) {
        this.logger.warn(
          `Supabase Auth admin global signOut failed with status ${error.status ?? 'unknown'}`,
        );
        throw new BadGatewayException({
          code: 'BAD_GATEWAY',
          message: 'Failed to revoke upstream refresh sessions.',
        });
      }
    } catch (error) {
      if (error instanceof BadGatewayException) {
        throw error;
      }
      this.mapUpstreamError(error, 'signOutGlobal');
    }
  }

  private mapUpstreamError(error: unknown, operation: string): never {
    const message = error instanceof Error ? error.message : 'unknown error';
    this.logger.error(`Supabase Admin ${operation} error: ${message}`);

    if (message.toLowerCase().includes('timeout')) {
      throw new GatewayTimeoutException({
        code: 'GATEWAY_TIMEOUT',
        message: 'Authentication provider request timed out.',
      });
    }

    throw new ServiceUnavailableException({
      code: 'SERVICE_UNAVAILABLE',
      message: 'Authentication provider is temporarily unavailable.',
    });
  }
}
