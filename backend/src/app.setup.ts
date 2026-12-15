import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import type { EnvConfig } from './config/env.schema';

/**
 * Shared NestJS application bootstrap configuration used by both `main.ts`
 * and E2E tests so security middleware, CORS, validation, and Swagger behave identically.
 */
export function configureApp(app: INestApplication): void {
  const configService = app.get(ConfigService<EnvConfig, true>);

  app.use(helmet());
  app.useWebSocketAdapter(new IoAdapter(app));
  app.setGlobalPrefix('api/v1');

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const corsOrigins = configService.get('CORS_ORIGINS', { infer: true });
  app.enableCors({
    origin: corsOrigins,
    credentials: true,
  });

  const nodeEnv = configService.get('NODE_ENV', { infer: true });
  if (nodeEnv !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('PLAYSPACE API')
      .setDescription('PLAYSPACE modular monolith REST API')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/v1/docs', app, document);
  }
}
