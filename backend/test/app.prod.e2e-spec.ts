import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

describe('PLAYSPACE Backend Production Mode (e2e)', () => {
  let prodApp: INestApplication;
  const originalEnv = { ...process.env };

  beforeAll(async () => {
    process.env.NODE_ENV = 'production';
    process.env.CORS_ORIGINS = 'https://admin.playspace.example';
    process.env.SUPABASE_URL = 'https://example-project.supabase.co';
    process.env.SUPABASE_JWKS_URL =
      'https://example-project.supabase.co/auth/v1/.well-known/jwks.json';
    process.env.SUPABASE_JWT_ISSUER =
      'https://example-project.supabase.co/auth/v1';
    process.env.LIVEKIT_URL = 'wss://example.livekit.cloud';

    const { AppModule } = await import('../src/app.module');
    const { configureApp } = await import('../src/app.setup');

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    prodApp = moduleRef.createNestApplication();
    configureApp(prodApp);
    await prodApp.init();
  });

  afterAll(async () => {
    if (prodApp) {
      await prodApp.close();
    }
    process.env = originalEnv;
  });

  it('disables Swagger endpoints in production (returns 404)', async () => {
    await request(prodApp.getHttpServer())
      .get('/api/v1/docs-json')
      .expect(404);

    await request(prodApp.getHttpServer()).get('/api/v1/docs').expect(404);
  });

  it('reports production environment on GET /api/v1/health', async () => {
    const res = await request(prodApp.getHttpServer())
      .get('/api/v1/health')
      .expect(200);

    expect(res.body.success).toBe(true);
    expect(res.body.data).toEqual({
      status: 'ok',
      check: 'liveness',
      service: 'playspace-backend',
      environment: 'production',
    });
  });
});
