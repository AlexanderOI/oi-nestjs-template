import { spawnSync } from 'node:child_process';

describe('scripts/user-role.ts', () => {
  it('prints its usage and exits 1 without arguments', () => {
    const result = spawnSync('bun', ['scripts/user-role.ts'], {
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Usage: bun run user:role <email> <role>');
  });
});
