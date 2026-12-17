import { createLogger } from '#/platform/logger/logger';

function capture(fn: () => void): string {
  const lines: string[] = [];
  const record = (chunk: string | Uint8Array) => {
    lines.push(String(chunk));
    return true;
  };
  const out = vi.spyOn(process.stdout, 'write').mockImplementation(record);
  const err = vi.spyOn(process.stderr, 'write').mockImplementation(record);
  try {
    fn();
  } finally {
    out.mockRestore();
    err.mockRestore();
  }
  return lines.join('');
}

const secrets = {
  email: 'ana@example.com',
  password: 'hunter2-password',
  authorization: 'Bearer secret-access-token',
  refreshToken: 'secret-refresh-token',
  token: 'secret-email-token',
};

describe('createLogger', () => {
  it('writes JSON lines in production, masking the redacted keys', () => {
    const output = capture(() =>
      createLogger('production').log(secrets, 'AuthService'),
    );

    const line = JSON.parse(output.trim()) as Record<string, unknown>;
    expect(line).toMatchObject({ level: 'log', context: 'AuthService' });
    expect(output).toContain('ana@example.com');
    for (const key of [
      'password',
      'authorization',
      'refreshToken',
      'token',
    ] as const) {
      expect(output).not.toContain(secrets[key]);
    }
  });

  it('drops debug and verbose in production', () => {
    const logger = createLogger('production');
    const output = capture(() => {
      logger.debug('debug line');
      logger.verbose('verbose line');
    });
    expect(output).toBe('');
  });

  it.each(['development', 'test'] as const)(
    'keeps debug and verbose, as text, in %s',
    (nodeEnv) => {
      const logger = createLogger(nodeEnv);
      const output = capture(() => {
        logger.debug('debug line');
        logger.verbose('verbose line');
      });
      expect(output).toContain('debug line');
      expect(output).toContain('verbose line');
      expect(() => JSON.parse(output.split('\n')[0])).toThrow();
    },
  );

  it('masks cookie and set-cookie headers, which carry the refresh token', () => {
    const headers = {
      host: 'api.test',
      cookie: 'refresh_token=secret-cookie-token',
      'set-cookie': [
        'refresh_token=secret-rotated-token; Path=/auth; HttpOnly',
      ],
    };

    for (const nodeEnv of ['production', 'development'] as const) {
      const output = capture(() => createLogger(nodeEnv).log({ headers }));

      expect(output).toContain('api.test');
      expect(output).not.toContain('secret-cookie-token');
      expect(output).not.toContain('secret-rotated-token');
    }
  });

  it('masks the redacted keys outside production too', () => {
    const output = capture(() => createLogger('development').log(secrets));
    expect(output).toContain('ana@example.com');
    expect(output).not.toContain(secrets.password);
    expect(output).not.toContain(secrets.refreshToken);
  });
});
