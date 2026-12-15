import { Injectable, LoggerService } from '@nestjs/common';

const BEARER_PATTERN = /Bearer\s+[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+/gi;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const SECRET_KV_PATTERN =
  /((?:password|secret|service_role_key|livekit_api_secret|authorization|token)\s*[:=]\s*)([^\s,;]+)/gi;

export function redactSensitiveText(input: string): string {
  return input
    .replace(BEARER_PATTERN, 'Bearer [REDACTED]')
    .replace(JWT_PATTERN, '[REDACTED_JWT]')
    .replace(SECRET_KV_PATTERN, '$1[REDACTED]');
}

/**
 * Structured logger that redacts JWTs, Bearer headers, and secret key-value
 * patterns before outputting text or production JSON logs.
 */
@Injectable()
export class StructuredLoggerService implements LoggerService {
  private readonly isProduction: boolean;

  constructor(nodeEnv = process.env.NODE_ENV) {
    this.isProduction = nodeEnv === 'production';
  }

  log(message: unknown, context?: string): void {
    this.emit('info', message, context);
  }

  error(message: unknown, trace?: string, context?: string): void {
    this.emit('error', message, context, trace);
  }

  warn(message: unknown, context?: string): void {
    this.emit('warn', message, context);
  }

  debug(message: unknown, context?: string): void {
    if (!this.isProduction) {
      this.emit('debug', message, context);
    }
  }

  verbose(message: unknown, context?: string): void {
    if (!this.isProduction) {
      this.emit('verbose', message, context);
    }
  }

  private emit(
    level: 'info' | 'warn' | 'error' | 'debug' | 'verbose',
    message: unknown,
    context?: string,
    trace?: string,
  ): void {
    const rawMsg =
      typeof message === 'string' ? message : JSON.stringify(message);
    const safeMessage = redactSensitiveText(rawMsg ?? '');
    const safeTrace = trace ? redactSensitiveText(trace) : undefined;

    if (this.isProduction) {
      const record = {
        timestamp: new Date().toISOString(),
        level,
        context: context ?? 'Application',
        message: safeMessage,
        ...(safeTrace ? { trace: safeTrace } : {}),
      };
      const line = JSON.stringify(record);
      if (level === 'error') {
        process.stderr.write(`${line}\n`);
      } else {
        process.stdout.write(`${line}\n`);
      }
      return;
    }

    const prefix = `[${new Date().toISOString()}] [${level.toUpperCase()}]${
      context ? ` [${context}]` : ''
    }`;
    const line = safeTrace
      ? `${prefix} ${safeMessage}\n${safeTrace}\n`
      : `${prefix} ${safeMessage}\n`;
    if (level === 'error') {
      process.stderr.write(line);
    } else {
      process.stdout.write(line);
    }
  }
}
