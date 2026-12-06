import { applyDecorators } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { PermissionPolicy } from '#/authorization/permission.policy';
import type { Permission } from '#/authorization/permissions';

/** Every listed permission is required. */
export function RequirePermission(...permissions: Permission[]) {
  return applyDecorators(
    ...permissions.map((permission) =>
      Can(PermissionPolicy, 'has', () => [permission] as const),
    ),
  );
}
