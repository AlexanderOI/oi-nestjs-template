import { ConflictException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { AuthUser } from '#/authorization/auth-user';
import { ALL_PERMISSIONS, isPermission } from '#/authorization/permissions';
import { isUniqueViolation, type Database } from '#/database/database';
import {
  rolePermissions,
  roles,
  userRoles,
  users,
  type NewUser,
  type User,
} from '#/database/schema';

const publicColumns = {
  id: users.id,
  email: users.email,
  name: users.name,
  createdAt: users.createdAt,
  username: users.username,
  avatar: users.avatar,
  verified: users.verified,
};

@Injectable()
export class UserRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async create(data: NewUser): Promise<User> {
    try {
      const [user] = await this.db
        .insert(users)
        .values(data)
        .returning(publicColumns);
      return user;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('Email or username already registered');
      }
      throw error;
    }
  }

  async findById(id: string): Promise<User | null> {
    const [user] = await this.db
      .select(publicColumns)
      .from(users)
      .where(eq(users.id, id));
    return user ?? null;
  }

  async findAuthUser(
    id: string,
  ): Promise<{ user: AuthUser; tokenVersion: number } | null> {
    const [row] = await this.db
      .select({ user: publicColumns, tokenVersion: users.tokenVersion })
      .from(users)
      .where(eq(users.id, id));
    if (!row) return null;

    const userRoleRows = await this.db
      .select({ id: roles.id, name: roles.name, isSystem: roles.isSystem })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(eq(userRoles.userId, id));
    const permissions = userRoleRows.some((role) => role.isSystem)
      ? ALL_PERMISSIONS
      : await this.permissionsOf(userRoleRows.map((role) => role.id));

    return {
      tokenVersion: row.tokenVersion,
      user: {
        ...row.user,
        roles: userRoleRows.map(({ id: roleId, name }) => ({
          id: roleId,
          name,
        })),
        permissions,
      },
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

  async findCredentials(email: string) {
    const [row] = await this.db
      .select({
        user: publicColumns,
        password: users.password,
        tokenVersion: users.tokenVersion,
      })
      .from(users)
      .where(eq(users.email, email));
    return row ?? null;
  }

  async findPassword(id: string): Promise<string | null> {
    const [row] = await this.db
      .select({ password: users.password })
      .from(users)
      .where(eq(users.id, id));
    return row?.password ?? null;
  }

  async markVerified(id: string, email: string): Promise<boolean> {
    const updated = await this.db
      .update(users)
      .set({ verified: true })
      .where(and(eq(users.id, id), eq(users.email, email)))
      .returning({ id: users.id });
    return updated.length > 0;
  }

  /** Stores the new hash and invalidates every access token issued before. */
  async updatePassword(id: string, passwordHash: string): Promise<number> {
    const [row] = await this.db
      .update(users)
      .set({
        password: passwordHash,
        tokenVersion: sql`${users.tokenVersion} + 1`,
      })
      .where(eq(users.id, id))
      .returning({ tokenVersion: users.tokenVersion });
    return row.tokenVersion;
  }

  async bumpTokenVersion(id: string): Promise<number> {
    const [row] = await this.db
      .update(users)
      .set({ tokenVersion: sql`${users.tokenVersion} + 1` })
      .where(eq(users.id, id))
      .returning({ tokenVersion: users.tokenVersion });
    return row.tokenVersion;
  }
}
