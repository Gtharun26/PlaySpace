import { validateEnv } from './env.validation';

function buildValidEnv(): Record<string, string> {
  return {
    NODE_ENV: 'test',
    PORT: '3000',
    CORS_ORIGINS: 'http://localhost:5173, http://localhost:8080',
    SUPABASE_URL: 'https://example-project.supabase.co',
    SUPABASE_ANON_KEY: 'test-anon-key',
    SUPABASE_JWKS_URL:
      'https://example-project.supabase.co/auth/v1/.well-known/jwks.json',
    SUPABASE_JWT_ISSUER: 'https://example-project.supabase.co/auth/v1',
    SUPABASE_JWT_AUDIENCE: 'authenticated',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
    DATABASE_URL: 'postgresql://postgres:test@localhost:5432/playspace_test',
    LIVEKIT_URL: 'wss://example.livekit.cloud',
    LIVEKIT_API_KEY: 'test-livekit-key',
    LIVEKIT_API_SECRET: 'test-livekit-secret',
  };
}

describe('validateEnv', () => {
  it('accepts a valid non-production environment configuration and applies defaults', () => {
    const validated = validateEnv(buildValidEnv());

    expect(validated.NODE_ENV).toBe('test');
    expect(validated.PORT).toBe(3000);
    expect(validated.CORS_ORIGINS).toEqual([
      'http://localhost:5173',
      'http://localhost:8080',
    ]);
    expect(validated.DM_DELETE_FOR_EVERYONE_WINDOW_SECONDS).toBe(900);
  });

  it('rejects missing required secrets without exposing existing secret values', () => {
    const env = buildValidEnv();
    const sensitiveSecret = 'super-secret-livekit-value-12345';
    env.LIVEKIT_API_SECRET = sensitiveSecret;
    delete env.SUPABASE_SERVICE_ROLE_KEY;

    let caughtError: Error | undefined;
    try {
      validateEnv(env);
    } catch (error) {
      caughtError = error as Error;
    }

    expect(caughtError).toBeDefined();
    expect(caughtError?.message).toContain('Environment validation failed');
    expect(caughtError?.message).toContain('SUPABASE_SERVICE_ROLE_KEY');
    expect(caughtError?.message).not.toContain(sensitiveSecret);
  });

  it('rejects wildcard and malformed CORS origins', () => {
    const wildcardEnv = buildValidEnv();
    wildcardEnv.CORS_ORIGINS = '*';
    expect(() => validateEnv(wildcardEnv)).toThrow('CORS_ORIGINS');

    const pathEnv = buildValidEnv();
    pathEnv.CORS_ORIGINS = 'https://admin.playspace.example/admin';
    expect(() => validateEnv(pathEnv)).toThrow('CORS_ORIGINS');

    const emptyEnv = buildValidEnv();
    emptyEnv.CORS_ORIGINS = '   ';
    expect(() => validateEnv(emptyEnv)).toThrow('CORS_ORIGINS');

    const nonHttpEnv = buildValidEnv();
    nonHttpEnv.CORS_ORIGINS = 'ftp://admin.playspace.example';
    expect(() => validateEnv(nonHttpEnv)).toThrow('CORS_ORIGINS');
  });

  it('rejects non-HTTPS Supabase/CORS and non-WSS LiveKit URLs in production', () => {
    const cases: Array<[string, string]> = [
      ['SUPABASE_URL', 'http://example-project.supabase.co'],
      [
        'SUPABASE_JWKS_URL',
        'http://example-project.supabase.co/auth/v1/.well-known/jwks.json',
      ],
      ['SUPABASE_JWT_ISSUER', 'http://example-project.supabase.co/auth/v1'],
      ['CORS_ORIGINS', 'http://admin.playspace.example'],
      ['LIVEKIT_URL', 'ws://example.livekit.cloud'],
    ];

    for (const [key, insecureValue] of cases) {
      const env = {
        ...buildValidEnv(),
        NODE_ENV: 'production',
        CORS_ORIGINS: 'https://admin.playspace.example',
        [key]: insecureValue,
      };

      expect(() => validateEnv(env)).toThrow(key);
    }
  });

  it('accepts a valid HTTPS/WSS production configuration', () => {
    const env = {
      ...buildValidEnv(),
      NODE_ENV: 'production',
      CORS_ORIGINS: 'https://admin.playspace.example',
    };

    const validated = validateEnv(env);
    expect(validated.NODE_ENV).toBe('production');
    expect(validated.CORS_ORIGINS).toEqual(['https://admin.playspace.example']);
  });

  it('rejects invalid PORT, DATABASE_URL, and DM_DELETE_FOR_EVERYONE_WINDOW_SECONDS', () => {
    const badPort = buildValidEnv();
    badPort.PORT = '70000';
    expect(() => validateEnv(badPort)).toThrow('PORT');

    const badDb = buildValidEnv();
    badDb.DATABASE_URL = 'mysql://localhost:3306/playspace';
    expect(() => validateEnv(badDb)).toThrow('DATABASE_URL');

    const badWindow = buildValidEnv();
    badWindow.DM_DELETE_FOR_EVERYONE_WINDOW_SECONDS = '0';
    expect(() => validateEnv(badWindow)).toThrow(
      'DM_DELETE_FOR_EVERYONE_WINDOW_SECONDS',
    );
  });
});
