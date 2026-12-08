import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

// Resolved from this file, so the test passes from any working directory.
const root = resolve(import.meta.dirname, '../../..');
const script = resolve(root, 'scripts/user-role.ts');

const spawnScript = (args: string[]) =>
  spawnSync('bun', [script, ...args], {
    cwd: root,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });

describe('scripts/user-role.ts', { timeout: 30_000 }, () => {
  it('prints its usage and exits 1 without arguments', () => {
    const result = spawnScript([]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Usage: bun run user:role <email> <role>');
  });

  // Roles belong to a company now (companies S1): there is no global role to
  // give, and the old admin role is the platform admin flag (S2).
  it('explains that roles are per company and exits 1 without touching the database', () => {
    const result = spawnScript(['ana@example.com', 'admin']);

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr.trim()).toBe(
      'Roles belong to a company now: give them through the company membership. ' +
        'For the platform admin run ADMIN_EMAIL=<email> bun run admin:create.',
    );
  });
});
