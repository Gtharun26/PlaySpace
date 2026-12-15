import { envSchema, type EnvConfig } from './env.schema';

/**
 * Validates raw environment variables against `envSchema` at NestJS startup.
 * Throws a descriptive error (without printing secret values) to fail fast.
 */
export function validateEnv(config: Record<string, unknown>): EnvConfig {
  const parsed = envSchema.safeParse(config);

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Environment validation failed: ${issues}`);
  }

  return parsed.data;
}
