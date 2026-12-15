import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { IsString, MinLength } from 'class-validator';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { Public } from '../src/modules/auth/decorators/auth.decorators';

class SamplePayloadDto {
  @IsString()
  @MinLength(3)
  name!: string;
}

@Public()
@Controller('test-harness')
class TestHarnessController {
  @Get('no-content')
  @HttpCode(204)
  noContent(): void {
    return;
  }

  @Post('validate')
  @HttpCode(200)
  validate(@Body() body: SamplePayloadDto): { accepted: string } {
    return { accepted: body.name };
  }

  @Get('boom')
  boom(): never {
    throw new Error('Sensitive DB password leaked: super_secret_999');
  }
}

describe('PLAYSPACE Backend Core (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [TestHarnessController],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns standard envelope and liveness status on GET /api/v1/health with Helmet headers', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(200);

    expect(res.headers['x-correlation-id']).toBeDefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeDefined();
    expect(res.body).toEqual({
      success: true,
      data: {
        status: 'ok',
        check: 'liveness',
        service: 'playspace-backend',
        environment: 'test',
      },
      meta: {
        timestamp: expect.any(String),
        correlationId: res.headers['x-correlation-id'],
      },
    });
  });

  it('propagates valid x-correlation-id and replaces invalid x-correlation-id', async () => {
    const validId = 'client-trace_01.ok';
    const validRes = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('x-correlation-id', validId)
      .expect(200);

    expect(validRes.headers['x-correlation-id']).toBe(validId);
    expect(validRes.body.meta.correlationId).toBe(validId);

    const invalidId = 'invalid correlation id!';
    const replacedRes = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('x-correlation-id', invalidId)
      .expect(200);

    expect(replacedRes.headers['x-correlation-id']).not.toBe(invalidId);
    expect(replacedRes.headers['x-correlation-id']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(replacedRes.body.meta.correlationId).toBe(
      replacedRes.headers['x-correlation-id'],
    );
  });

  it('enforces CORS allowlist headers for allowed origins and omits them for disallowed origins', async () => {
    const allowedRes = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('Origin', 'http://localhost:5173')
      .expect(200);

    expect(allowedRes.headers['access-control-allow-origin']).toBe(
      'http://localhost:5173',
    );
    expect(allowedRes.headers['access-control-allow-credentials']).toBe('true');

    const disallowedRes = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('Origin', 'https://evil.example.com')
      .expect(200);

    expect(disallowedRes.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('returns an empty body for HTTP 204 No Content', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/test-harness/no-content')
      .expect(204);

    expect(res.text).toBe('');
    expect(res.body).toEqual({});
  });

  it('validates DTOs and rejects non-whitelisted properties with standard 400 error envelope', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/test-harness/validate')
      .send({ name: 'ok', extraField: 'not-allowed' })
      .expect(400);

    expect(res.body).toEqual({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed.',
        details: expect.arrayContaining([
          expect.stringContaining('extraField'),
        ]),
      },
      meta: {
        timestamp: expect.any(String),
        path: '/api/v1/test-harness/validate',
        correlationId: res.headers['x-correlation-id'],
      },
    });
  });

  it('redacts unhandled 500 error details and omits query strings from meta.path', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/test-harness/boom?token=sensitive_query_secret')
      .expect(500);

    expect(res.body).toEqual({
      success: false,
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected internal error occurred.',
        details: [],
      },
      meta: {
        timestamp: expect.any(String),
        path: '/api/v1/test-harness/boom',
        correlationId: res.headers['x-correlation-id'],
      },
    });
    expect(JSON.stringify(res.body)).not.toContain('super_secret_999');
    expect(JSON.stringify(res.body)).not.toContain('sensitive_query_secret');
  });

  it('returns standard error envelope for unknown routes', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/non-existent?secret=abc')
      .expect(404);

    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('RESOURCE_NOT_FOUND');
    expect(res.body.meta.path).toBe('/api/v1/non-existent');
    expect(res.body.meta.correlationId).toBe(res.headers['x-correlation-id']);
  });

  it('exposes Swagger JSON documentation in non-production environments', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/docs-json')
      .expect(200);

    expect(res.body.openapi).toBeDefined();
    expect(res.body.info?.title).toBe('PLAYSPACE API');
  });
});
