import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  ne,
  notInArray,
  sql,
} from 'drizzle-orm';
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
import { RoleNameTakenError } from '#/modules/role/role.errors';
import {
  membershipRoles,
  rolePermissions,
  roles,
} from '#/modules/role/role.schema';
import { isUniqueViolation } from '#/platform/database/errors';

export interface MemberCompany {
  id: string;
  name: string;
  slug: string;
  logo: string;
  roles: string[];
  isAdmin: boolean;
}

export const ADMIN_ROLE_NAME = 'Admin';

export interface Role {
  id: string;
  name: string;
  description: string;
  isSystem: boolean;
  permissions: CompanyPermission[];
  memberCount: number;
}

export interface RoleChanges {
  name?: string;
  description?: string;
  permissions?: CompanyPermission[];
}

// Stored permissions outside the company catalog are ignored.
function effectivePermissions(
  isSystem: boolean,
  stored: Iterable<string | null>,
): CompanyPermission[] {
  if (isSystem) return ALL_COMPANY_PERMISSIONS;

  const granted = new Set(stored);

  return ALL_COMPANY_PERMISSIONS.filter((p) => granted.has(p));
}

export interface GrantableRole {
  id: string;
  name: string;
  isSystem: boolean;
  permissions: CompanyPermission[];
}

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
      permissions: effectivePermissions(system, granted),
    };
  }

  async list(
    companyId: string,
    roleId?: string,
    db: Executor = this.db,
  ): Promise<Role[]> {
    const rows = await db
      .select({
        id: roles.id,
        name: roles.name,
        description: roles.description,
        isSystem: roles.isSystem,
        memberCount: sql<number>`(select count(*) from ${membershipRoles} where ${membershipRoles.companyId} = ${roles.companyId} and ${membershipRoles.roleId} = ${roles.id})`.mapWith(
          Number,
        ),
        permission: rolePermissions.permission,
      })
      .from(roles)
      .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
      .where(
        and(
          eq(roles.companyId, companyId),
          roleId === undefined ? undefined : eq(roles.id, roleId),
        ),
      )
      .orderBy(desc(roles.isSystem), sql`lower(${roles.name})`, asc(roles.id));

    const found = new Map<string, { role: Role; stored: string[] }>();

    for (const { permission, ...role } of rows) {
      let entry = found.get(role.id);

      if (!entry) {
        entry = { role: { ...role, permissions: [] }, stored: [] };
        found.set(role.id, entry);
      }

      if (permission !== null) entry.stored.push(permission);
    }

    return [...found.values()].map(({ role, stored }) => ({
      ...role,
      permissions: effectivePermissions(role.isSystem, stored),
    }));
  }

  async findById(
    companyId: string,
    roleId: string,
    db: Executor = this.db,
  ): Promise<Role | null> {
    return (await this.list(companyId, roleId, db))[0] ?? null;
  }

  // Serializes role name changes and member changes that could leave the
  // company without an active Admin, so the checks that follow hold until
  // the transaction commits. NO KEY UPDATE leaves inserts that reference the
  // company free. Take it before any role or membership lock.
  async lockCompany(companyId: string, tx: Transaction) {
    await tx
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.id, companyId))
      .for('no key update');
  }

  async nameTaken(
    companyId: string,
    name: string,
    exceptRoleId: string | null,
    tx: Transaction,
  ): Promise<boolean> {
    const [row] = await tx
      .select({ id: roles.id })
      .from(roles)
      .where(
        and(
          eq(roles.companyId, companyId),
          sql`lower(${roles.name}) = lower(${name})`,
          exceptRoleId === null ? undefined : ne(roles.id, exceptRoleId),
        ),
      )
      .limit(1);

    return row !== undefined;
  }

  async lockForUpdate(
    companyId: string,
    roleId: string,
    tx: Transaction,
  ): Promise<Pick<
    Role,
    'id' | 'name' | 'description' | 'isSystem' | 'permissions'
  > | null> {
    const [role] = await tx
      .select({
        id: roles.id,
        name: roles.name,
        description: roles.description,
        isSystem: roles.isSystem,
      })
      .from(roles)
      .where(and(eq(roles.companyId, companyId), eq(roles.id, roleId)))
      .for('update');
    if (!role) return null;

    const stored = await tx
      .select({ permission: rolePermissions.permission })
      .from(rolePermissions)
      .where(eq(rolePermissions.roleId, roleId));

    return {
      ...role,
      permissions: effectivePermissions(
        role.isSystem,
        stored.map((row) => row.permission),
      ),
    };
  }

  /** @throws RoleNameTakenError when the name is taken with the same case. */
  async create(
    companyId: string,
    data: { name: string; description: string; permissions: CompanyPermission[] },
    tx: Transaction,
  ): Promise<string> {
    const [role] = await tx
      .insert(roles)
      .values({ companyId, name: data.name, description: data.description })
      .returning({ id: roles.id })
      .catch(nameTaken);

    await this.setPermissions(role.id, data.permissions, tx);

    return role.id;
  }

  /** For a role locked with lockForUpdate() in `tx`. */
  async update(
    companyId: string,
    roleId: string,
    { permissions, ...fields }: RoleChanges,
    tx: Transaction,
  ) {
    if (fields.name !== undefined || fields.description !== undefined) {
      await tx
        .update(roles)
        .set(fields)
        .where(and(eq(roles.companyId, companyId), eq(roles.id, roleId)))
        .catch(nameTaken);
    }

    if (permissions !== undefined) {
      await tx
        .delete(rolePermissions)
        .where(
          inArray(
            rolePermissions.roleId,
            tx
              .select({ id: roles.id })
              .from(roles)
              .where(and(eq(roles.companyId, companyId), eq(roles.id, roleId))),
          ),
        );

      await this.setPermissions(roleId, permissions, tx);
    }
  }

  // Its permissions and membership_roles rows go with it (cascade).
  async delete(companyId: string, roleId: string, tx: Transaction) {
    await tx
      .delete(roles)
      .where(and(eq(roles.companyId, companyId), eq(roles.id, roleId)));
  }

  private async setPermissions(
    roleId: string,
    permissions: CompanyPermission[],
    tx: Transaction,
  ) {
    if (permissions.length === 0) return;

    await tx
      .insert(rolePermissions)
      .values(permissions.map((permission) => ({ roleId, permission })));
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

  /**
   * The roles among `roleIds` that belong to the company, with their
   * permissions, share-locked until `tx` ends so no edit or deletion of them
   * runs in between. Ordered by id.
   */
  async lockForGrant(
    companyId: string,
    roleIds: string[],
    db: Executor = this.db,
  ): Promise<GrantableRole[]> {
    if (roleIds.length === 0) return [];

    const found = await db
      .select({ id: roles.id, name: roles.name, isSystem: roles.isSystem })
      .from(roles)
      .where(and(eq(roles.companyId, companyId), inArray(roles.id, roleIds)))
      .orderBy(asc(roles.id))
      .for('share');
    if (found.length === 0) return [];

    const stored = await db
      .select({
        roleId: rolePermissions.roleId,
        permission: rolePermissions.permission,
      })
      .from(rolePermissions)
      .where(
        inArray(
          rolePermissions.roleId,
          found.map((role) => role.id),
        ),
      );

    return found.map((role) => ({
      ...role,
      permissions: effectivePermissions(
        role.isSystem,
        stored.filter((row) => row.roleId === role.id).map((row) => row.permission),
      ),
    }));
  }

  async memberRoleIds(
    companyId: string,
    userId: string,
    db: Executor = this.db,
  ): Promise<string[]> {
    const rows = await db
      .select({ roleId: membershipRoles.roleId })
      .from(membershipRoles)
      .where(
        and(
          eq(membershipRoles.companyId, companyId),
          eq(membershipRoles.userId, userId),
        ),
      );

    return rows.map((row) => row.roleId);
  }

  /** The member ends up holding exactly `roleIds` (those still in the company). */
  async replaceMemberRoles(
    companyId: string,
    userId: string,
    roleIds: string[],
    tx: Transaction,
  ) {
    await tx
      .delete(membershipRoles)
      .where(
        and(
          eq(membershipRoles.companyId, companyId),
          eq(membershipRoles.userId, userId),
          roleIds.length > 0
            ? notInArray(membershipRoles.roleId, roleIds)
            : undefined,
        ),
      );

    await this.grant(companyId, userId, roleIds, tx);
  }

  // Run after locking the company, the membership and its roles: those locks
  // keep the count true until the transaction commits.
  async otherActiveAdmins(
    companyId: string,
    userId: string,
    tx: Transaction,
  ): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(memberships)
      .innerJoin(
        membershipRoles,
        and(
          eq(membershipRoles.companyId, memberships.companyId),
          eq(membershipRoles.userId, memberships.userId),
        ),
      )
      .innerJoin(
        roles,
        and(
          eq(roles.id, membershipRoles.roleId),
          eq(roles.companyId, membershipRoles.companyId),
        ),
      )
      .where(
        and(
          eq(memberships.companyId, companyId),
          eq(memberships.status, 'active'),
          ne(memberships.userId, userId),
          eq(roles.isSystem, true),
        ),
      );

    return row.n;
  }

  async names(
    companyId: string,
    roleIds: string[],
    db: Executor = this.db,
  ): Promise<{ id: string; name: string }[]> {
    if (roleIds.length === 0) return [];

    return db
      .select({ id: roles.id, name: roles.name })
      .from(roles)
      .where(and(eq(roles.companyId, companyId), inArray(roles.id, roleIds)))
      .orderBy(desc(roles.isSystem), sql`lower(${roles.name})`, asc(roles.id));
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

  async memberCompanies(userId: string): Promise<MemberCompany[]> {
    const rows = await this.db
      .select({
        id: companies.id,
        name: companies.name,
        slug: companies.slug,
        logo: companies.logo,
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
          logo: row.logo,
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

function nameTaken(error: unknown): never {
  if (isUniqueViolation(error)) throw new RoleNameTakenError({ cause: error });
  throw error;
}
