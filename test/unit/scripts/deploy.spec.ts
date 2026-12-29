import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../..');
const checkEnv = 'run --rm --no-deps app node dist/check-env.js';
const checkFailed =
  'ERROR: the environment check failed: nothing was migrated and the running version was left untouched. Fix .env.production (see the output above) and deploy again.';
const releaseFailed =
  'ERROR: the release step failed: the running version was left untouched. Fix the cause (see the output above) and deploy again.';

// Stubs for docker and git: each records its arguments; docker also records the
// APP_ENV_FILE it sees and the content of that file, and fails the environment
// check with STUB_CHECK_EXIT and the release step with STUB_RELEASE_EXIT.
const dockerStub = `#!/bin/sh
printf '%s\\n' "docker $*" >> "$STUB_DIR/calls.log"
printf '%s\\n' "$APP_ENV_FILE" >> "$STUB_DIR/env.log"
if [ -f "$APP_ENV_FILE" ]; then head -n 1 "$APP_ENV_FILE" >> "$STUB_DIR/content.log"; else echo missing >> "$STUB_DIR/content.log"; fi
case "$*" in
  *"dist/check-env.js"*) exit "\${STUB_CHECK_EXIT:-0}" ;;
  *"run --rm release"*) exit "\${STUB_RELEASE_EXIT:-0}" ;;
esac
exit 0
`;
const gitStub = `#!/bin/sh
printf '%s\\n' "git $*" >> "$STUB_DIR/calls.log"
exit 0
`;

// The script runs from a temporary copy of the repository root, so no file is
// ever created in the repository.
describe('scripts/deploy.sh', { timeout: 30_000 }, () => {
  let work: string;
  let stubs: string;
  let shellRoot: string;

  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), 'deploy-work-'));
    stubs = mkdtempSync(join(tmpdir(), 'deploy-stubs-'));
    mkdirSync(join(work, 'scripts'));
    copyFileSync(
      join(root, 'scripts/deploy.sh'),
      join(work, 'scripts/deploy.sh'),
    );
    writeFileSync(join(stubs, 'docker'), dockerStub);
    writeFileSync(join(stubs, 'git'), gitStub);
    chmodSync(join(stubs, 'docker'), 0o755);
    chmodSync(join(stubs, 'git'), 0o755);
    // The work directory as the shell spells it (/c/... on Git Bash, symlinks
    // resolved on macOS), so expected paths compare exactly on every platform.
    shellRoot = spawnSync('sh', ['-c', 'pwd'], {
      cwd: work,
      encoding: 'utf8',
    }).stdout.trim();
  });

  afterEach(() => {
    rmSync(work, { recursive: true, force: true });
    rmSync(stubs, { recursive: true, force: true });
  });

  function deploy(env: Record<string, string> = {}) {
    const inherited = { ...process.env };
    delete inherited.ENV_FILE;
    delete inherited.APP_ENV_FILE;
    delete inherited.DEPLOY_SKIP_PULL;
    const pathKey =
      Object.keys(inherited).find((key) => key.toUpperCase() === 'PATH') ??
      'PATH';
    return spawnSync('sh', ['scripts/deploy.sh'], {
      cwd: work,
      encoding: 'utf8',
      env: {
        ...inherited,
        [pathKey]: `${stubs}${delimiter}${inherited[pathKey] ?? ''}`,
        STUB_DIR: stubs,
        ...env,
      },
    });
  }

  const lines = (file: string) =>
    existsSync(join(stubs, file))
      ? readFileSync(join(stubs, file), 'utf8').trim().split('\n')
      : [];

  const calls = () => lines('calls.log');

  // Every docker call must see the same absolute APP_ENV_FILE, pointing at the
  // env file written by the test.
  function expectAppEnvFile(expected: string, content: string) {
    const seen = lines('env.log');
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen)).toEqual(new Set([expected]));
    expect(expected.startsWith('/')).toBe(true);
    expect(new Set(lines('content.log'))).toEqual(new Set([content]));
  }

  const compose = (envFile: string, command: string) =>
    `docker compose -f deploy/compose.yml --env-file ${envFile} ${command}`;

  it('exits 1 without the env file and runs nothing', () => {
    const result = deploy();

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(
      'ERROR: .env.production not found: create it in the repository root (docs/guide.md, "Deploy (Docker on a VPS)").\n',
    );
    expect(calls()).toEqual([]);
  });

  it('names a missing ENV_FILE in the error', () => {
    const result = deploy({ ENV_FILE: 'nope/prod.vars' });

    expect(result.status).toBe(1);
    expect(result.stderr).toBe(
      'ERROR: nope/prod.vars not found: create it in the repository root (docs/guide.md, "Deploy (Docker on a VPS)").\n',
    );
    expect(calls()).toEqual([]);
  });

  it('pulls, builds, checks the environment, releases, starts and lists, in that order, with .env.production', () => {
    writeFileSync(join(work, '.env.production'), 'MARK=default\n');

    const result = deploy();

    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(calls()).toEqual([
      'git pull --ff-only',
      compose('.env.production', 'build'),
      compose('.env.production', checkEnv),
      compose('.env.production', 'run --rm release'),
      compose('.env.production', 'up -d'),
      compose('.env.production', 'ps'),
    ]);
    expectAppEnvFile(`${shellRoot}/.env.production`, 'MARK=default');
  });

  it('skips git pull with DEPLOY_SKIP_PULL=1', () => {
    writeFileSync(join(work, '.env.production'), 'MARK=default\n');

    const result = deploy({ DEPLOY_SKIP_PULL: '1' });

    expect(result.status).toBe(0);
    expect(calls()).toEqual([
      compose('.env.production', 'build'),
      compose('.env.production', checkEnv),
      compose('.env.production', 'run --rm release'),
      compose('.env.production', 'up -d'),
      compose('.env.production', 'ps'),
    ]);
  });

  // Compose resolves env_file against deploy/, so a relative ENV_FILE must reach
  // it as an absolute path, even through a directory name with a space.
  it('makes a relative ENV_FILE in a directory with a space absolute', () => {
    mkdirSync(join(work, 'my env'));
    writeFileSync(join(work, 'my env', 'prod.vars'), 'MARK=spaced\n');

    const result = deploy({ ENV_FILE: 'my env/prod.vars' });

    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(calls()).toContain(compose('my env/prod.vars', 'build'));
    expectAppEnvFile(`${shellRoot}/my env/prod.vars`, 'MARK=spaced');
  });

  it('passes an absolute ENV_FILE through unchanged', () => {
    mkdirSync(join(work, 'abs'));
    writeFileSync(join(work, 'abs', 'prod.vars'), 'MARK=absolute\n');
    const envFile = `${shellRoot}/abs/prod.vars`;

    const result = deploy({ ENV_FILE: envFile });

    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expectAppEnvFile(envFile, 'MARK=absolute');
  });

  // Bad variables must stop the deploy before the database is migrated.
  it('exits 1 before the release step when the environment check fails', () => {
    writeFileSync(join(work, '.env.production'), 'MARK=default\n');

    const result = deploy({ STUB_CHECK_EXIT: '1' });

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(`${checkFailed}\n`);
    expect(calls()).toEqual([
      'git pull --ff-only',
      compose('.env.production', 'build'),
      compose('.env.production', checkEnv),
    ]);
  });

  it('names ENV_FILE in the error when the environment check fails', () => {
    writeFileSync(join(work, 'prod.vars'), 'MARK=custom\n');

    const result = deploy({ ENV_FILE: 'prod.vars', STUB_CHECK_EXIT: '1' });

    expect(result.status).toBe(1);
    expect(result.stderr).toBe(
      `${checkFailed.replace('.env.production', 'prod.vars')}\n`,
    );
  });

  // A failed release must leave the running version serving: no up, no ps.
  it('exits 1 and never replaces the app when the release step fails', () => {
    writeFileSync(join(work, '.env.production'), 'MARK=default\n');

    const result = deploy({ STUB_RELEASE_EXIT: '3' });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(releaseFailed);
    expect(calls()).toEqual([
      'git pull --ff-only',
      compose('.env.production', 'build'),
      compose('.env.production', checkEnv),
      compose('.env.production', 'run --rm release'),
    ]);
  });
});
