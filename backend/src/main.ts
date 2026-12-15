import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { StructuredLoggerService } from './common/logging/structured-logger.service';
import type { EnvConfig } from './config/env.schema';

async function bootstrap(): Promise<void> {
  const logger = new StructuredLoggerService(process.env.NODE_ENV);
  const app = await NestFactory.create(AppModule, { logger });
  configureApp(app);

  const configService = app.get(ConfigService<EnvConfig, true>);
  const port = configService.get('PORT', { infer: true });
  await app.listen(port);
}

void bootstrap();
