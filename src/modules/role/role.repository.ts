import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  ALL_COMPANY_PERMISSIONS,
  type CompanyPermission,
} from '#/modules/authorization/permissions';
import type { Database, Executor, Transaction } from '#/database';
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

export interface MemberCompany {
  id: string;
  name: string;
  slug: string;
  roles: string[];
  isAdmin: boolean;
}

export const ADMIN_ROLE_NAME = 'Admin';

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

  async createSystemAdmin(companyId: string, tx: Transaction) {
    const [role] = await tx
      .insert(roles)
      .values({
        companyId,
        name: ADMIN_ROLE_NAME,
        description: 'Every company permission',
        isSystem: true,
      })
      .returning({ id: roles.id });
    return role.id;
  }

  /** The ids among `roleIds` that are roles of the company. */
  async idsInCompany(
    companyId: string,
    roleIds: string[],
    db: Executor = this.db,
  ): Promise<string[]> {
    if (roleIds.length === 0) return [];
    const rows = await db
      .select({ id: roles.id })
      .from(roles)
      .where(and(eq(roles.companyId, companyId), inArray(roles.id, roleIds)));
    return rows.map((row) => row.id);
  }

  // Roles deleted since, or of another company, are skipped.
  async grant(
    companyId: string,
    userId: string,
    roleIds: string[],
    tx: Transaction,
  ) {
    if (roleIds.length === 0) return;
    await tx
      .insert(membershipRoles)
      .select(
        tx
          .select({
            companyId: roles.companyId,
            userId: sql<string>`${userId}::uuid`.as('user_id'),
            roleId: roles.id,
          })
          .from(roles)
          .where(
            and(eq(roles.companyId, companyId), inArray(roles.id, roleIds)),
          ),
      )
      .onConflictDoNothing();
  }

  // The caller's active memberships in active companies.
  async memberCompanies(userId: string): Promise<MemberCompany[]> {
    const rows = await this.db
      .select({
        id: companies.id,
        name: companies.name,
        slug: companies.slug,
        roleName: roles.name,
        isSystem: roles.isSystem,
      })
      .from(memberships)
      .innerJoin(companies, eq(companies.id, memberships.companyId))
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
      .where(
        and(
          eq(memberships.userId, userId),
          eq(memberships.status, 'active'),
          eq(companies.active, true),
        ),
      )
      .orderBy(asc(companies.name), asc(companies.slug), asc(roles.name));

    const found = new Map<string, MemberCompany>();
    for (const row of rows) {
      let company = found.get(row.id);
      if (!company) {
        company = {
          id: row.id,
          name: row.name,
          slug: row.slug,
          roles: [],
          isAdmin: false,
        };
        found.set(row.id, company);
      }
      if (row.roleName !== null) company.roles.push(row.roleName);
      if (row.isSystem) company.isAdmin = true;
    }
    return [...found.values()];
  }
}
