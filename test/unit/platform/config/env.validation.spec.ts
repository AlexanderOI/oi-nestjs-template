import { validateEnv } from '#/platform/config/env.validation';

describe('validateEnv', () => {
  const valid = {
    DATABASE_URL: 'postgres://postgres:postgres@localhost:5432/app',
    JWT_SECRET: 'a'.repeat(32),
    APP_URL: 'http://localhost:5173',
  };
  const production = {
    ...valid,
    NODE_ENV: 'production',
    STORAGE_DRIVER: 's3',
    S3_ENDPOINT: 'https://account123.r2.cloudflarestorage.com',
    S3_PUBLIC_BUCKET: 'app-public',
    S3_PRIVATE_BUCKET: 'app-private',
    S3_PUBLIC_URL: 'https://cdn.example.com',
    AWS_ACCESS_KEY_ID: 'r2-access-key',
    AWS_SECRET_ACCESS_KEY: 'r2-secret-key',
  };

  it('applies defaults and converts numbers', () => {
    const env = validateEnv({ ...valid, PORT: '8000' });

    expect(env).toMatchObject({
      NODE_ENV: 'development',
      PORT: 8000,
      THROTTLE_LIMIT: 100,
      MAIL_FROM: 'no-reply@example.com',
      REQUIRE_EMAIL_VERIFICATION: false,
    });
  });

  it('reads REQUIRE_EMAIL_VERIFICATION as a boolean', () => {
    expect(
      validateEnv({ ...valid, REQUIRE_EMAIL_VERIFICATION: 'true' })
        .REQUIRE_EMAIL_VERIFICATION,
    ).toBe(true);
    expect(
      validateEnv({ ...valid, REQUIRE_EMAIL_VERIFICATION: 'false' })
        .REQUIRE_EMAIL_VERIFICATION,
    ).toBe(false);
  });

  it('splits CORS_ORIGINS into a list, empty by default', () => {
    expect(validateEnv(valid).CORS_ORIGINS).toEqual([]);
    expect(
      validateEnv({
        ...valid,
        CORS_ORIGINS: 'http://localhost:5173, https://app.example.com',
      }).CORS_ORIGINS,
    ).toEqual(['http://localhost:5173', 'https://app.example.com']);
  });

  it('rejects a CORS origin that is not a URL', () => {
    expect(() =>
      validateEnv({ ...valid, CORS_ORIGINS: 'http://ok.test,*' }),
    ).toThrow(/CORS_ORIGINS/);
  });

  it.each(['http://front.test/', 'https://a.test/app', 'ftp://files.test'])(
    'rejects the CORS origin %s (a bare scheme://host[:port] is required)',
    (origin) => {
      expect(() =>
        validateEnv({ ...valid, CORS_ORIGINS: `http://ok.test,${origin}` }),
      ).toThrow(/CORS_ORIGINS/);
    },
  );

  it('accepts CORS origins with a port', () => {
    expect(
      validateEnv({
        ...valid,
        CORS_ORIGINS: 'http://localhost:5173,https://app.example.com:8443',
      }).CORS_ORIGINS,
    ).toEqual(['http://localhost:5173', 'https://app.example.com:8443']);
  });

  it('reads SHUTDOWN_DELAY_MS as a number, 0 by default', () => {
    expect(validateEnv(valid).SHUTDOWN_DELAY_MS).toBe(0);
    expect(
      validateEnv({ ...valid, SHUTDOWN_DELAY_MS: '15000' }).SHUTDOWN_DELAY_MS,
    ).toBe(15000);
  });

  it('reads SWAGGER_ENABLED as a boolean, false by default', () => {
    expect(validateEnv(valid).SWAGGER_ENABLED).toBe(false);
    expect(
      validateEnv({ ...valid, SWAGGER_ENABLED: 'true' }).SWAGGER_ENABLED,
    ).toBe(true);
  });

  it('reads REDIS_URL, redis://localhost:6379 by default', () => {
    expect(validateEnv(valid).REDIS_URL).toBe('redis://localhost:6379');
    expect(
      validateEnv({
        ...valid,
        REDIS_URL: 'rediss://user:pass@cache.test:6380/1',
      }).REDIS_URL,
    ).toBe('rediss://user:pass@cache.test:6380/1');
  });

  it('reads QUEUE_WORKERS as a boolean, true by default', () => {
    expect(validateEnv(valid).QUEUE_WORKERS).toBe(true);
    expect(
      validateEnv({ ...valid, QUEUE_WORKERS: 'false' }).QUEUE_WORKERS,
    ).toBe(false);
    expect(validateEnv({ ...valid, QUEUE_WORKERS: 'true' }).QUEUE_WORKERS).toBe(
      true,
    );
  });

  it('reads SIGNUP_ENABLED as a boolean, true by default', () => {
    expect(validateEnv(valid).SIGNUP_ENABLED).toBe(true);
    expect(
      validateEnv({ ...valid, SIGNUP_ENABLED: 'false' }).SIGNUP_ENABLED,
    ).toBe(false);
  });

  it('reads MAX_COMPANIES_PER_USER as a number, 10 by default', () => {
    expect(validateEnv(valid).MAX_COMPANIES_PER_USER).toBe(10);
    expect(
      validateEnv({ ...valid, MAX_COMPANIES_PER_USER: '3' })
        .MAX_COMPANIES_PER_USER,
    ).toBe(3);
  });

  it('defaults storage to the local driver under ./storage, with R2 region auto', () => {
    const env = validateEnv(valid);

    expect(env.STORAGE_DRIVER).toBe('local');
    expect(env.STORAGE_ROOT).toBe('./storage');
    expect(env.S3_REGION).toBe('auto');
    expect(env.STORAGE_SIGNING_KEY).toBeUndefined();
  });

  it.each([
    ['unset', {}],
    ['local', { STORAGE_DRIVER: 'local', STORAGE_SIGNING_KEY: 'k'.repeat(32) }],
  ])(
    'refuses production with STORAGE_DRIVER %s (local files are lost on every deploy)',
    (_case, storage) => {
      expect(() =>
        validateEnv({ ...valid, NODE_ENV: 'production', ...storage }),
      ).toThrow('NODE_ENV=production needs STORAGE_DRIVER=s3');
    },
  );

  it('accepts production with STORAGE_DRIVER=s3', () => {
    expect(validateEnv(production).STORAGE_DRIVER).toBe('s3');
  });

  it('defaults the refresh cookie to SameSite lax, no domain, Secure only in production', () => {
    const env = validateEnv(valid);

    expect(env.REFRESH_COOKIE_SAME_SITE).toBe('lax');
    expect(env.REFRESH_COOKIE_DOMAIN).toBeUndefined();
    expect(env.REFRESH_COOKIE_SECURE).toBe(false);
    expect(validateEnv(production).REFRESH_COOKIE_SECURE).toBe(true);
    expect(
      validateEnv({ ...valid, NODE_ENV: 'test' }).REFRESH_COOKIE_SECURE,
    ).toBe(false);
  });

  it('reads the refresh cookie settings', () => {
    const env = validateEnv({
      ...production,
      REFRESH_COOKIE_SAME_SITE: 'none',
      REFRESH_COOKIE_DOMAIN: '.example.com',
      REFRESH_COOKIE_SECURE: 'true',
    });

    expect(env).toMatchObject({
      REFRESH_COOKIE_SAME_SITE: 'none',
      REFRESH_COOKIE_DOMAIN: '.example.com',
      REFRESH_COOKIE_SECURE: true,
    });
    expect(
      validateEnv({
        ...production,
        REFRESH_COOKIE_SECURE: 'false',
      }).REFRESH_COOKIE_SECURE,
    ).toBe(false);
    expect(
      validateEnv({ ...valid, REFRESH_COOKIE_SAME_SITE: 'strict' })
        .REFRESH_COOKIE_SAME_SITE,
    ).toBe('strict');
  });

  it('treats an empty REFRESH_COOKIE_SAME_SITE, REFRESH_COOKIE_DOMAIN or REFRESH_COOKIE_SECURE as unset', () => {
    const env = validateEnv({
      ...production,
      REFRESH_COOKIE_SAME_SITE: '',
      REFRESH_COOKIE_DOMAIN: '',
      REFRESH_COOKIE_SECURE: '',
    });

    expect(env.REFRESH_COOKIE_SAME_SITE).toBe('lax');
    expect(env.REFRESH_COOKIE_DOMAIN).toBeUndefined();
    expect(env.REFRESH_COOKIE_SECURE).toBe(true);
  });

  it('accepts REFRESH_COOKIE_SAME_SITE=none in production without REFRESH_COOKIE_SECURE (Secure by default)', () => {
    const env = validateEnv({
      ...production,
      REFRESH_COOKIE_SAME_SITE: 'none',
    });

    expect(env.REFRESH_COOKIE_SAME_SITE).toBe('none');
    expect(env.REFRESH_COOKIE_SECURE).toBe(true);
  });

  it.each([
    ['REFRESH_COOKIE_SECURE=false', { REFRESH_COOKIE_SECURE: 'false' }],
    ['the development default', {}],
    [
      'NODE_ENV=production and REFRESH_COOKIE_SECURE=false',
      { ...production, REFRESH_COOKIE_SECURE: 'false' },
    ],
  ])(
    'rejects REFRESH_COOKIE_SAME_SITE=none with %s (browsers drop it without Secure)',
    (_case, override) => {
      expect(() =>
        validateEnv({
          ...valid,
          REFRESH_COOKIE_SAME_SITE: 'none',
          ...override,
        }),
      ).toThrow(
        'REFRESH_COOKIE_SAME_SITE=none needs REFRESH_COOKIE_SECURE=true',
      );
    },
  );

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
    ['a missing APP_URL', { APP_URL: undefined }, /APP_URL/],
    ['an APP_URL without protocol', { APP_URL: 'example.com' }, /APP_URL/],
    ['a non-smtp SMTP_URL', { SMTP_URL: 'http://mail' }, /SMTP_URL/],
    [
      'a non-redis REDIS_URL',
      { REDIS_URL: 'http://cache:6379' },
      /REDIS_URL must be a redis:\/\/ or rediss:\/\/ URL/,
    ],
    ['an empty REDIS_URL', { REDIS_URL: '' }, /REDIS_URL/],
    [
      'a QUEUE_WORKERS that is not a boolean',
      { QUEUE_WORKERS: 'yes' },
      /QUEUE_WORKERS/,
    ],
    [
      'a negative SHUTDOWN_DELAY_MS',
      { SHUTDOWN_DELAY_MS: '-1' },
      /SHUTDOWN_DELAY_MS/,
    ],
    [
      'a SHUTDOWN_DELAY_MS that is not a number',
      { SHUTDOWN_DELAY_MS: 'abc' },
      /SHUTDOWN_DELAY_MS/,
    ],
    [
      'a SWAGGER_ENABLED that is not a boolean',
      { SWAGGER_ENABLED: 'yes' },
      /SWAGGER_ENABLED/,
    ],
    [
      'a SIGNUP_ENABLED that is not a boolean',
      { SIGNUP_ENABLED: 'yes' },
      /SIGNUP_ENABLED/,
    ],
    [
      'a negative MAX_COMPANIES_PER_USER',
      { MAX_COMPANIES_PER_USER: '-1' },
      /MAX_COMPANIES_PER_USER/,
    ],
    [
      'a MAX_COMPANIES_PER_USER that is not a number',
      { MAX_COMPANIES_PER_USER: 'many' },
      /MAX_COMPANIES_PER_USER/,
    ],
    [
      'a REFRESH_COOKIE_SAME_SITE in another case (Lax)',
      { REFRESH_COOKIE_SAME_SITE: 'Lax' },
      /REFRESH_COOKIE_SAME_SITE/,
    ],
    [
      'an unknown REFRESH_COOKIE_SAME_SITE',
      { REFRESH_COOKIE_SAME_SITE: 'always' },
      /REFRESH_COOKIE_SAME_SITE/,
    ],
    [
      'a REFRESH_COOKIE_SECURE that is not a boolean',
      { REFRESH_COOKIE_SECURE: 'yes' },
      /REFRESH_COOKIE_SECURE/,
    ],
    [
      'a REFRESH_COOKIE_DOMAIN with a scheme',
      { REFRESH_COOKIE_DOMAIN: 'https://example.com' },
      /REFRESH_COOKIE_DOMAIN/,
    ],
    [
      'a REQUIRE_EMAIL_VERIFICATION that is not a boolean',
      { REQUIRE_EMAIL_VERIFICATION: 'yes' },
      /REQUIRE_EMAIL_VERIFICATION/,
    ],
  ])('rejects %s', (_case, override, message) => {
    expect(() => validateEnv({ ...valid, ...override })).toThrow(message);
  });

  it('lists every problem at once', () => {
    expect(() => validateEnv({})).toThrow(/DATABASE_URL[\s\S]*JWT_SECRET/);
  });
});
