import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { EnvConfig } from '../../config/env.schema';
import { DatabaseService } from '../../database/database.service';
import { Public } from '../auth/decorators/auth.decorators';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly configService: ConfigService<EnvConfig, true>,
    private readonly db: DatabaseService,
  ) {}

  @Get()
  @Public()
  @ApiOperation({ summary: 'Check PLAYSPACE backend service liveness' })
  getHealth() {
    return {
      status: 'ok',
      check: 'liveness',
      service: 'playspace-backend',
      environment: this.configService.get('NODE_ENV', { infer: true }),
    };
  }

  @Get('ready')
  @Public()
  @ApiOperation({
    summary: 'Check PLAYSPACE backend readiness (verifies PostgreSQL ping)',
  })
  async getReadiness() {
    const dbUp = await this.db.ping();
    if (!dbUp) {
      throw new ServiceUnavailableException({
        code: 'SERVICE_UNAVAILABLE',
        message: 'PostgreSQL dependency is not ready.',
      });
    }

    return {
      status: 'ok',
      check: 'readiness',
      service: 'playspace-backend',
      environment: this.configService.get('NODE_ENV', { infer: true }),
      dependencies: {
        postgresql: 'up',
      },
    };
  }
}
