import type { NextFunction, Response } from 'express';
import {
  CORRELATION_ID_HEADER,
  CorrelationIdMiddleware,
  type RequestWithCorrelation,
} from './correlation-id.middleware';

const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function runMiddleware(incomingHeader?: string | string[]) {
  const middleware = new CorrelationIdMiddleware();
  const headers: Record<string, string | string[] | undefined> = {};
  if (incomingHeader !== undefined) {
    headers[CORRELATION_ID_HEADER] = incomingHeader;
  }

  const req = {
    headers,
    header: (name: string) => {
      const value = headers[name.toLowerCase()];
      return typeof value === 'string' ? value : undefined;
    },
  } as unknown as RequestWithCorrelation;
  const responseHeaders: Record<string, string> = {};
  const res = {
    setHeader: jest.fn((name: string, value: string) => {
      responseHeaders[name.toLowerCase()] = value;
    }),
  } as unknown as Response;
  const next = jest.fn() as NextFunction;

  middleware.use(req, res, next);

  return { req, responseHeaders, next };
}

describe('CorrelationIdMiddleware', () => {
  it('generates a UUID when the correlation header is absent', () => {
    const { req, responseHeaders, next } = runMiddleware();

    expect(req.correlationId).toMatch(UUID_V4_REGEX);
    expect(responseHeaders[CORRELATION_ID_HEADER]).toBe(req.correlationId);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('propagates a valid correlation ID matching /^[a-zA-Z0-9._-]+$/', () => {
    const validId = 'req_trace-01.abcXYZ';
    const { req, responseHeaders, next } = runMiddleware(validId);

    expect(req.correlationId).toBe(validId);
    expect(responseHeaders[CORRELATION_ID_HEADER]).toBe(validId);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid, oversized, whitespace, or control-character IDs and generates a UUID', () => {
    const invalidInputs = [
      '',
      '   ',
      'a'.repeat(129),
      'bad id with spaces',
      'bad\r\ninjected',
      'bad\x00null',
      'bad/slash',
      'bad<script>',
    ];

    for (const badInput of invalidInputs) {
      const { req, responseHeaders, next } = runMiddleware(badInput);

      expect(req.correlationId).not.toBe(badInput);
      expect(req.correlationId).toMatch(UUID_V4_REGEX);
      expect(responseHeaders[CORRELATION_ID_HEADER]).toBe(req.correlationId);
      expect(next).toHaveBeenCalledTimes(1);
    }
  });
});
