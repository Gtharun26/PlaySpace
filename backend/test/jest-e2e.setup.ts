process.env.NODE_ENV = 'test';
process.env.PORT = '3000';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.SUPABASE_URL = 'https://example-project.supabase.co';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
process.env.SUPABASE_JWKS_URL =
  'https://example-project.supabase.co/auth/v1/.well-known/jwks.json';
process.env.SUPABASE_JWT_ISSUER =
  'https://example-project.supabase.co/auth/v1';
process.env.SUPABASE_JWT_AUDIENCE = 'authenticated';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
process.env.DATABASE_URL =
  'postgresql://postgres:test@localhost:5432/playspace_test';
process.env.LIVEKIT_URL = 'wss://example.livekit.cloud';
process.env.LIVEKIT_API_KEY = 'test-livekit-key';
process.env.LIVEKIT_API_SECRET = 'test-livekit-secret';
