import { Policy } from '@nestjs/authorization';
import type { AuthUser } from '#/modules/authorization/auth-user';
import { companyRequired } from '#/modules/authorization/company-header';
import {
  isCompanyPermission,
  type Permission,
} from '#/modules/authorization/permissions';

@Policy()
export class PermissionPolicy {
  has(user: AuthUser | null, permission: Permission) {
    if (!user) return false;

    if (!isCompanyPermission(permission)) {
      return user.platformPermissions.includes(permission);
    }

    if (user.companyId === null) throw companyRequired();

    return user.permissions.includes(permission);
  }
}
