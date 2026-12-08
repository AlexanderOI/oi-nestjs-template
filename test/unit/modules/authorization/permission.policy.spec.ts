import type { AuthUser } from '#/modules/authorization/auth-user';
import { PermissionPolicy } from '#/modules/authorization/permission.policy';
import {
  ALL_PERMISSIONS,
  isPermission,
} from '#/modules/authorization/permissions';

describe('PermissionPolicy', () => {
  const policy = new PermissionPolicy();
  const user = (permissions: AuthUser['permissions']) =>
    ({ permissions }) as AuthUser;

  it('allows a user whose roles grant the permission', () => {
    expect(policy.has(user(['users.view']), 'users.view')).toBe(true);
  });

  it('denies a user without it, and a guest', () => {
    expect(policy.has(user(['users.view']), 'users.edit')).toBe(false);
    expect(policy.has(user([]), 'users.view')).toBe(false);
    expect(policy.has(null, 'users.view')).toBe(false);
  });
});

describe('permission catalog', () => {
  it('names each permission module.action', () => {
    expect(ALL_PERMISSIONS).toContain('users.edit');
    expect(ALL_PERMISSIONS).toContain('roles.delete');
  });

  it('recognizes only catalog permissions', () => {
    expect(isPermission('users.view')).toBe(true);
    expect(isPermission('users.fly')).toBe(false);
  });
});
