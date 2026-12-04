import { validateEnv } from '#/config/env.validation';

describe('validateEnv', () => {
  const valid = {
    DATABASE_URL: 'postgres://postgres:postgres@localhost:5432/app',
    JWT_SECRET: 'a'.repeat(32),
  };

  it('applies defaults and converts numbers', () => {
    const env = validateEnv({ ...valid, PORT: '8000' });

    expect(env).toMatchObject({
      NODE_ENV: 'development',
      PORT: 8000,
      THROTTLE_LIMIT: 100,
    });
  });

  it('keeps TRUST_PROXY as text', () => {
    expect(validateEnv({ ...valid, TRUST_PROXY: '1' }).TRUST_PROXY).toBe('1');
  });

  it.each([
    ['a missing JWT_SECRET', { JWT_SECRET: undefined }, /JWT_SECRET/],
    ['a short JWT_SECRET', { JWT_SECRET: 'short' }, /at least 32/],
    ['a missing DATABASE_URL', { DATABASE_URL: undefined }, /DATABASE_URL/],
    ['a non-postgres DATABASE_URL', { DATABASE_URL: 'mysql://x' }, /postgres/],
    ['a PORT that is not a number', { PORT: 'abc' }, /PORT/],
    ['an unknown NODE_ENV', { NODE_ENV: 'staging' }, /NODE_ENV/],
    ['a THROTTLE_LIMIT of 0', { THROTTLE_LIMIT: '0' }, /THROTTLE_LIMIT/],
  ])('rejects %s', (_case, override, message) => {
    expect(() => validateEnv({ ...valid, ...override })).toThrow(message);
  });

  it('lists every problem at once', () => {
    expect(() => validateEnv({})).toThrow(/DATABASE_URL[\s\S]*JWT_SECRET/);
  });
});
