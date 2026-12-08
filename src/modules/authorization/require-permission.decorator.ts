import { applyDecorators } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { ApiCompanyHeader } from '#/modules/authorization/company-header';
import { PermissionPolicy } from '#/modules/authorization/permission.policy';
import {
  isCompanyPermission,
  type Permission,
} from '#/modules/authorization/permissions';

/** Every listed permission is required; a company one needs X-Company-Id. */
export function RequirePermission(...permissions: Permission[]) {
  return applyDecorators(
    ...(permissions.some(isCompanyPermission)
      ? [ApiCompanyHeader({ required: true })]
      : []),
    ...permissions.map((permission) =>
      Can(PermissionPolicy, 'has', () => [permission] as const),
    ),
  );
}
