import {
  redactSensitiveText,
  StructuredLoggerService,
} from './structured-logger.service';

describe('StructuredLoggerService', () => {
  it('redacts Bearer tokens, raw JWTs, and secret key-value strings', () => {
    const sampleJwt =
      'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.c2lnbmF0dXJlMTIz';
    const raw = `Auth failed for Bearer ${sampleJwt} with livekit_api_secret=topsecret_99 and token=${sampleJwt}`;
    const redacted = redactSensitiveText(raw);

    expect(redacted).not.toContain(sampleJwt);
    expect(redacted).not.toContain('topsecret_99');
    expect(redacted).toContain('Bearer [REDACTED]');
    expect(redacted).toContain('livekit_api_secret=[REDACTED]');
  });

  it('emits structured redacted JSON lines in production mode', () => {
    const writes: string[] = [];
    const spy = jest
      .spyOn(process.stdout, 'write')
      .mockImplementation((chunk: unknown) => {
        writes.push(String(chunk));
        return true;
      });

    try {
      const logger = new StructuredLoggerService('production');
      logger.log('Started with password=my_db_pass', 'Bootstrap');
      logger.debug('Debug hidden in production', 'Bootstrap');

      expect(writes.length).toBe(1);
      const parsed = JSON.parse(writes[0]!) as Record<string, unknown>;
      expect(parsed.level).toBe('info');
      expect(parsed.context).toBe('Bootstrap');
      expect(parsed.message).toBe('Started with password=[REDACTED]');
      expect(parsed.message).not.toContain('my_db_pass');
    } finally {
      spy.mockRestore();
    }
  });
});
