import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq } from 'drizzle-orm';
import {
  ALL_COMPANY_PERMISSIONS,
  type CompanyPermission,
} from '#/modules/authorization/permissions';
import type { Database } from '#/database';
import {
  companies,
  memberships,
  type MembershipStatus,
} from '#/modules/company/company.schema';
import {
  membershipRoles,
  rolePermissions,
  roles,
} from '#/modules/role/role.schema';

export interface CompanyAccess {
  companyActive: boolean;
  membershipStatus: MembershipStatus | null;
  roles: { id: string; name: string }[];
  permissions: CompanyPermission[];
}

@Injectable()
export class RoleRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  // One query: it runs on every request that sends X-Company-Id. Null when the
  // company does not exist. Stored permissions outside the company catalog are
  // ignored; a system role (the company's Admin) holds all of them.
  async companyAccess(
    userId: string,
    companyId: string,
  ): Promise<CompanyAccess | null> {
    const rows = await this.db
      .select({
        companyActive: companies.active,
        membershipStatus: memberships.status,
        roleId: roles.id,
        roleName: roles.name,
        isSystem: roles.isSystem,
        permission: rolePermissions.permission,
      })
      .from(companies)
      .leftJoin(
        memberships,
        and(
          eq(memberships.companyId, companies.id),
          eq(memberships.userId, userId),
        ),
      )
      .leftJoin(
        membershipRoles,
        and(
          eq(membershipRoles.companyId, memberships.companyId),
          eq(membershipRoles.userId, memberships.userId),
        ),
      )
      .leftJoin(
        roles,
        and(
          eq(roles.id, membershipRoles.roleId),
          eq(roles.companyId, membershipRoles.companyId),
        ),
      )
      .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
      .where(eq(companies.id, companyId))
      .orderBy(roles.name);
    if (rows.length === 0) return null;

    const found = new Map<string, string>();
    const granted = new Set<string>();
    let system = false;
    for (const row of rows) {
      if (row.roleId === null || row.roleName === null) continue;
      found.set(row.roleId, row.roleName);
      if (row.isSystem) system = true;
      if (row.permission !== null) granted.add(row.permission);
    }

    return {
      companyActive: rows[0].companyActive,
      membershipStatus: rows[0].membershipStatus,
      roles: [...found].map(([id, name]) => ({ id, name })),
      permissions: system
        ? ALL_COMPANY_PERMISSIONS
        : ALL_COMPANY_PERMISSIONS.filter((p) => granted.has(p)),
    };
  }
}
