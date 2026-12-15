import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export const CORRELATION_ID_HEADER = 'x-correlation-id';
const SAFE_CORRELATION_ID_PATTERN = /^[a-zA-Z0-9._-]+$/;

export interface RequestWithCorrelation extends Request {
  correlationId?: string;
}

/**
 * Validates incoming `x-correlation-id` against `/^[a-zA-Z0-9._-]+$/` (max 128 chars),
 * generating a new UUID if missing or invalid, and propagates it on request/response.
 */
@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  use(req: RequestWithCorrelation, res: Response, next: NextFunction): void {
    const incoming = req.header(CORRELATION_ID_HEADER);
    const correlationId =
      typeof incoming === 'string' &&
      incoming.length > 0 &&
      incoming.length <= 128 &&
      SAFE_CORRELATION_ID_PATTERN.test(incoming)
        ? incoming
        : randomUUID();

    req.correlationId = correlationId;
    res.setHeader(CORRELATION_ID_HEADER, correlationId);
    next();
  }
}
