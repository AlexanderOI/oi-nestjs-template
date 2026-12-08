import { applyDecorators } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { PermissionPolicy } from '#/modules/authorization/permission.policy';
import type { Permission } from '#/modules/authorization/permissions';

/** Every listed permission is required. */
export function RequirePermission(...permissions: Permission[]) {
  return applyDecorators(
    ...permissions.map((permission) =>
      Can(PermissionPolicy, 'has', () => [permission] as const),
    ),
  );
}
