import { ForbiddenException } from '@nestjs/common';
import { ALL_COMPANY_PERMISSIONS } from '#/modules/authorization/permissions';
import { assertMayAssign } from '#/modules/role/utils/escalation';

// users-roles-crud S3: who may give or take a role.
describe('assertMayAssign', () => {
  const admin = { id: 'admin', isSystem: true, permissions: ALL_COMPANY_PERMISSIONS };
  const viewers = { id: 'viewers', isSystem: false, permissions: ['users.view' as const] };
  const editors = { id: 'editors', isSystem: false, permissions: ['users.edit' as const] };
  const caller = (over: Partial<Parameters<typeof assertMayAssign>[0]> = {}) => ({
    isPlatformAdmin: false,
    roles: [],
    permissions: ['users.view' as const],
    ...over,
  });
  const refused = (fn: () => void) => {
    try {
      fn();
    } catch (error) {
      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as ForbiddenException).getResponse()).toMatchObject({
        code: 'permission_escalation',
      });
      return;
    }
    throw new Error('not refused');
  };

  it('allows roles whose permissions the caller holds, and no roles at all', () => {
    expect(() => assertMayAssign(caller(), [viewers])).not.toThrow();
    expect(() => assertMayAssign(caller(), [])).not.toThrow();
  });

  it('refuses a role with a permission the caller lacks', () => {
    refused(() => assertMayAssign(caller(), [viewers, editors]));
  });

  it('refuses the Admin role to a caller with every permission but not the role', () => {
    refused(() =>
      assertMayAssign(caller({ permissions: ALL_COMPANY_PERMISSIONS }), [admin]),
    );
  });

  it('lets Admin holders and the platform admin move the Admin role', () => {
    const all = { permissions: ALL_COMPANY_PERMISSIONS };
    expect(() =>
      assertMayAssign(caller({ ...all, roles: [{ id: 'admin' }] }), [admin, editors]),
    ).not.toThrow();
    expect(() =>
      assertMayAssign(caller({ ...all, isPlatformAdmin: true }), [admin]),
    ).not.toThrow();
  });
});
