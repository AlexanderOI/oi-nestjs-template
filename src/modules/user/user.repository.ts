import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '#/database';
import { isUniqueViolation } from '#/platform/database/errors';
import { users, type NewUser, type User } from '#/modules/user/user.schema';
import { DuplicateUserError } from '#/modules/user/user.errors';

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

  /** @throws DuplicateUserError when the email or username is taken. */
  async create(data: NewUser): Promise<User> {
    try {
      const [user] = await this.db
        .insert(users)
        .values(data)
        .returning(publicColumns);
      return user;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new DuplicateUserError({ cause: error });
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

  async findTokenOwner(id: string): Promise<{
    user: User;
    tokenVersion: number;
    isPlatformAdmin: boolean;
  } | null> {
    const [row] = await this.db
      .select({
        user: publicColumns,
        tokenVersion: users.tokenVersion,
        isPlatformAdmin: users.isPlatformAdmin,
      })
      .from(users)
      .where(eq(users.id, id));
    return row ?? null;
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
