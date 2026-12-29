import type { AuthUser } from '#/modules/authorization/auth-user';
import { PermissionPolicy } from '#/modules/authorization/permission.policy';
import { BadRequestException } from '@nestjs/common';
import {
  ALL_COMPANY_PERMISSIONS,
  ALL_PERMISSIONS,
  ALL_PLATFORM_PERMISSIONS,
  isCompanyPermission,
  isPermission,
} from '#/modules/authorization/permissions';

describe('PermissionPolicy', () => {
  const policy = new PermissionPolicy();
  const user = (fields: Partial<AuthUser>) =>
    ({
      companyId: 'c1',
      permissions: [],
      platformPermissions: [],
      ...fields,
    }) as AuthUser;

  it('allows a user whose roles in the active company grant the permission', () => {
    expect(
      policy.has(user({ permissions: ['users.view'] }), 'users.view'),
    ).toBe(true);
  });

  it('denies a user without it, and a guest', () => {
    expect(
      policy.has(user({ permissions: ['users.view'] }), 'users.edit'),
    ).toBe(false);
    expect(policy.has(user({}), 'users.view')).toBe(false);
    expect(policy.has(null, 'users.view')).toBe(false);
    expect(policy.has(null, 'companies.view')).toBe(false);
  });

  it('needs an active company for a company permission', () => {
    const outside = user({ companyId: null, permissions: ['users.view'] });

    expect(() => policy.has(outside, 'users.view')).toThrow(
      BadRequestException,
    );
    try {
      policy.has(outside, 'users.view');
    } catch (error) {
      expect((error as BadRequestException).getResponse()).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: 'This route needs the X-Company-Id header',
        code: 'company_required',
      });
    }
  });

  it('checks a platform permission against the platform permissions only', () => {
    const admin = user({
      companyId: null,
      platformPermissions: ['companies.view'],
    });

    expect(policy.has(admin, 'companies.view')).toBe(true);
    expect(policy.has(admin, 'companies.edit')).toBe(false);
    // A company permission list never grants a platform permission.
    expect(
      policy.has(
        user({ permissions: ['companies.view' as never] }),
        'companies.view',
      ),
    ).toBe(false);
  });
});

describe('permission catalog', () => {
  it('splits platform permissions from company permissions', () => {
    expect(ALL_PLATFORM_PERMISSIONS).toEqual([
      'companies.view',
      'companies.edit',
      'companies.deactivate',
    ]);
    expect(ALL_COMPANY_PERMISSIONS).toEqual([
      'company.edit',
      'users.view',
      'users.create',
      'users.edit',
      'users.delete',
      'roles.view',
      'roles.create',
      'roles.edit',
      'roles.delete',
      'audit.view',
    ]);
    expect(ALL_PERMISSIONS).toEqual([
      ...ALL_PLATFORM_PERMISSIONS,
      ...ALL_COMPANY_PERMISSIONS,
    ]);
  });

  it('recognizes only catalog permissions', () => {
    expect(isPermission('users.view')).toBe(true);
    expect(isPermission('companies.view')).toBe(true);
    expect(isPermission('users.fly')).toBe(false);
  });

  it('recognizes only company permissions as such', () => {
    expect(isCompanyPermission('company.edit')).toBe(true);
    expect(isCompanyPermission('roles.delete')).toBe(true);
    expect(isCompanyPermission('companies.view')).toBe(false);
    expect(isCompanyPermission('users.fly')).toBe(false);
  });
});
