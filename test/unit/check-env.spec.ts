const production: Record<string, string> = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgres://app:db-secret@postgres:5432/app',
  JWT_SECRET: 'j'.repeat(32),
  APP_URL: 'https://app.example.com',
  STORAGE_DRIVER: 's3',
  S3_ENDPOINT: 'https://account123.r2.cloudflarestorage.com',
  S3_PUBLIC_BUCKET: 'app-public',
  S3_PRIVATE_BUCKET: 'app-private',
  S3_PUBLIC_URL: 'https://cdn.example.com',
  AWS_ACCESS_KEY_ID: 'r2-access-key',
  AWS_SECRET_ACCESS_KEY: 'r2-secret-key',
};

describe('check-env', () => {
  const previousExitCode = process.exitCode;

  afterEach(() => {
    process.exitCode = previousExitCode;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function checkEnv(override: Record<string, string> = {}) {
    for (const [name, value] of Object.entries({ ...production, ...override }))
      vi.stubEnv(name, value);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    process.exitCode = undefined;

    vi.resetModules();
    await import('#/check-env');

    return {
      exitCode: process.exitCode,
      stdout: log.mock.calls.flat(),
      stderr: error.mock.calls.flat(),
    };
  }

  it('accepts complete production variables', async () => {
    expect(await checkEnv()).toEqual({
      exitCode: undefined,
      stdout: ['Environment variables are valid'],
      stderr: [],
    });
  });

  it('exits 1 listing every problem, without printing any value', async () => {
    const { exitCode, stdout, stderr } = await checkEnv({
      JWT_SECRET: 'short-secret',
      S3_ENDPOINT: '',
    });

    expect(exitCode).toBe(1);
    expect(stdout).toEqual([]);
    expect(stderr).toHaveLength(1);
    expect(stderr[0]).toMatch(/^Invalid environment variables:\n/);
    expect(stderr[0]).toContain('JWT_SECRET must be at least 32 characters');
    expect(stderr[0]).toContain('S3_ENDPOINT');
    expect(stderr[0]).not.toMatch(/short-secret|db-secret|r2-secret-key/);
  });

  // Well-formed for validateEnv, but the disks or the mail transport throw at startup.
  it.each([
    ['S3_ENDPOINT', 'https://x.r2.cloudflarestorage.com/app-private'],
    ['S3_PUBLIC_BUCKET', 'ab'],
    ['S3_REGION', 'WEUR'],
    ['S3_PUBLIC_URL', 'https://cdn.example.com/?a=1'],
    ['SMTP_URL', 'smtp://user:pa#ss@mail.example.com:587'],
  ])('refuses %s=%s, which the app cannot start with', async (name, value) => {
    const { exitCode, stdout, stderr } = await checkEnv({ [name]: value });

    expect(exitCode).toBe(1);
    expect(stdout).toEqual([]);
    expect(stderr).toHaveLength(1);
    expect(stderr[0]).not.toMatch(/pa#ss|r2-secret-key/);
  });
});
