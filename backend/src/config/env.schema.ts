import { z } from 'zod';

function isValidHttpOrigin(value: string): boolean {
  if (value === '*' || value.includes('*')) {
    return false;
  }
  try {
    const parsed = new URL(value);
    const isHttp =
      parsed.protocol === 'http:' || parsed.protocol === 'https:';
    return isHttp && parsed.origin === value;
  } catch {
    return false;
  }
}

/**
 * Zod schema for PLAYSPACE backend startup configuration validation (SEC-02).
 * Distinguishes public/runtime configuration from mandatory backend-only secrets.
 */
export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    CORS_ORIGINS: z
      .string()
      .min(1, 'CORS_ORIGINS is required')
      .transform((val) =>
        val
          .split(',')
          .map((origin) => origin.trim())
          .filter((origin) => origin.length > 0),
      )
      .refine((origins) => origins.length > 0, {
        message: 'CORS_ORIGINS must contain at least one valid origin',
      })
      .refine((origins) => origins.every(isValidHttpOrigin), {
        message:
          'CORS_ORIGINS must contain only valid HTTP/HTTPS origins without wildcards or paths',
      }),

    // Supabase public & JWT verification configuration
    SUPABASE_URL: z.string().url('SUPABASE_URL must be a valid URL'),
    SUPABASE_ANON_KEY: z.string().min(1, 'SUPABASE_ANON_KEY is required'),
    SUPABASE_JWKS_URL: z.string().url('SUPABASE_JWKS_URL must be a valid URL'),
    SUPABASE_JWT_ISSUER: z
      .string()
      .url('SUPABASE_JWT_ISSUER must be a valid URL'),
    SUPABASE_JWT_AUDIENCE: z.string().min(1).default('authenticated'),

    // Backend-only secrets
    SUPABASE_SERVICE_ROLE_KEY: z
      .string()
      .min(1, 'SUPABASE_SERVICE_ROLE_KEY is required'),
    DATABASE_URL: z
      .string()
      .min(1, 'DATABASE_URL is required')
      .refine(
        (val) =>
          val.startsWith('postgres://') || val.startsWith('postgresql://'),
        { message: 'DATABASE_URL must be a valid PostgreSQL connection URL' },
      ),

    // LiveKit configuration (URL public; API key/secret backend-only)
    LIVEKIT_URL: z
      .string()
      .min(1, 'LIVEKIT_URL is required')
      .refine((val) => val.startsWith('ws://') || val.startsWith('wss://'), {
        message: 'LIVEKIT_URL must start with ws:// or wss://',
      }),
    LIVEKIT_API_KEY: z.string().min(1, 'LIVEKIT_API_KEY is required'),
    LIVEKIT_API_SECRET: z.string().min(1, 'LIVEKIT_API_SECRET is required'),

    // Configurable feature settings
    DM_DELETE_FOR_EVERYONE_WINDOW_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(900),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV !== 'production') {
      return;
    }

    const httpsFields: Array<{ key: keyof typeof data; value: string }> = [
      { key: 'SUPABASE_URL', value: data.SUPABASE_URL },
      { key: 'SUPABASE_JWKS_URL', value: data.SUPABASE_JWKS_URL },
      { key: 'SUPABASE_JWT_ISSUER', value: data.SUPABASE_JWT_ISSUER },
    ];

    for (const field of httpsFields) {
      if (!field.value.startsWith('https://')) {
        ctx.addIssue({
          code: 'custom',
          path: [field.key],
          message: `${String(field.key)} must use https:// in production`,
        });
      }
    }

    if (!data.LIVEKIT_URL.startsWith('wss://')) {
      ctx.addIssue({
        code: 'custom',
        path: ['LIVEKIT_URL'],
        message: 'LIVEKIT_URL must use wss:// in production',
      });
    }

    for (const origin of data.CORS_ORIGINS) {
      if (!origin.startsWith('https://')) {
        ctx.addIssue({
          code: 'custom',
          path: ['CORS_ORIGINS'],
          message: 'CORS_ORIGINS must use https:// origins in production',
        });
        break;
      }
    }
  });

export type EnvConfig = z.infer<typeof envSchema>;
