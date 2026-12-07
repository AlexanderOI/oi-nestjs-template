import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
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

  /**
   * The user's roles and what they allow, in one query (it runs on every
   * authenticated request). A system role allows everything.
   */
  async accessOf(userId: string): Promise<UserAccess> {
    // One row per (role, permission); a role without permissions gives one
    // row with a null permission.
    const rows = await this.db
      .select({
        id: roles.id,
        name: roles.name,
        isSystem: roles.isSystem,
        permission: rolePermissions.permission,
      })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
      .where(eq(userRoles.userId, userId));

    const userRolesById = new Map<string, { id: string; name: string }>();
    const permissions = new Set<Permission>();
    let isSystem = false;
    for (const row of rows) {
      userRolesById.set(row.id, { id: row.id, name: row.name });
      isSystem ||= row.isSystem;
      // Rows left over from a permission removed from the catalog are ignored.
      if (row.permission && isPermission(row.permission)) {
        permissions.add(row.permission);
      }
    }

    return {
      roles: [...userRolesById.values()],
      permissions: isSystem ? ALL_PERMISSIONS : [...permissions],
    };
  }
}
