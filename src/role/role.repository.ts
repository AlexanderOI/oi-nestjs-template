import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq, inArray } from 'drizzle-orm';
import {
  ALL_PERMISSIONS,
  isPermission,
  type Permission,
} from '#/authorization/permissions';
import type { Database } from '#/database/database';
import { rolePermissions, roles, userRoles } from '#/database/schema';

export interface UserAccess {
  roles: { id: string; name: string }[];
  permissions: Permission[];
}

@Injectable()
export class RoleRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** The user's roles and what they allow. A system role allows everything. */
  async accessOf(userId: string): Promise<UserAccess> {
    const userRoleRows = await this.db
      .select({ id: roles.id, name: roles.name, isSystem: roles.isSystem })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(eq(userRoles.userId, userId));
    const permissions = userRoleRows.some((role) => role.isSystem)
      ? ALL_PERMISSIONS
      : await this.permissionsOf(userRoleRows.map((role) => role.id));

    return {
      roles: userRoleRows.map(({ id, name }) => ({ id, name })),
      permissions,
    };
  }

  // Rows left over from a permission removed from the catalog are ignored.
  private async permissionsOf(roleIds: string[]) {
    if (roleIds.length === 0) return [];
    const rows = await this.db
      .selectDistinct({ permission: rolePermissions.permission })
      .from(rolePermissions)
      .where(inArray(rolePermissions.roleId, roleIds));
    return rows.map((row) => row.permission).filter(isPermission);
  }
}
