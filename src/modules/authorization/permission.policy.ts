import { Policy } from '@nestjs/authorization';
import type { AuthUser } from '#/modules/authorization/auth-user';
import type { Permission } from '#/modules/authorization/permissions';

@Policy()
export class PermissionPolicy {
  has(user: AuthUser | null, permission: Permission) {
    return user?.permissions.includes(permission) ?? false;
  }
}
