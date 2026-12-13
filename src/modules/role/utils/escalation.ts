import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { CompanyPermission } from '#/modules/authorization/permissions';

export const invalidRoles = () =>
  new BadRequestException({
    statusCode: 400,
    error: 'Bad Request',
    message: 'Every role must belong to the company',
    code: 'invalid_roles',
  });

export const permissionEscalation = () =>
  new ForbiddenException({
    statusCode: 403,
    error: 'Forbidden',
    message: 'You can only grant, change or remove permissions you hold',
    code: 'permission_escalation',
  });

// Nobody grants, changes or removes a permission they do not hold. Admin
// holders and the platform admin hold the whole catalog, so this never
// stops them.
export function assertHolds(
  caller: { permissions: readonly CompanyPermission[] },
  permissions: readonly CompanyPermission[],
) {
  if (permissions.every((p) => caller.permissions.includes(p))) return;
  throw permissionEscalation();
}

export interface Grantor {
  isPlatformAdmin: boolean;
  roles: readonly { id: string }[];
  permissions: readonly CompanyPermission[];
}

/**
 * Giving or taking these roles (to a member, or in an invitation): the caller
 * holds every permission of each, and the system Admin role only moves at the
 * hands of one of its holders or the platform admin.
 */
export function assertMayAssign(
  caller: Grantor,
  roles: readonly { id: string; isSystem: boolean; permissions: readonly CompanyPermission[] }[],
) {
  for (const role of roles) {
    if (
      role.isSystem &&
      !caller.isPlatformAdmin &&
      !caller.roles.some((held) => held.id === role.id)
    ) {
      throw permissionEscalation();
    }

    assertHolds(caller, role.permissions);
  }
}
