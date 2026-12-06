import { Policy } from '@nestjs/authorization';
import type { AuthUser } from '#/authorization/auth-user';
import type { Permission } from '#/authorization/permissions';

@Policy()
export class PermissionPolicy {
  has(user: AuthUser | null, permission: Permission) {
    return user?.permissions.includes(permission) ?? false;
  }
}
