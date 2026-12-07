import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

// Resolved from this file, so the test passes from any working directory.
const root = resolve(import.meta.dirname, '../../..');
const script = resolve(root, 'scripts/user-role.ts');

describe('scripts/user-role.ts', () => {
  it('prints its usage and exits 1 without arguments', () => {
    const result = spawnSync('bun', [script], {
      cwd: root,
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Usage: bun run user:role <email> <role>');
  });
});
