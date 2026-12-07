import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, sql } from 'drizzle-orm';
import { isUniqueViolation, type Database } from '#/database/database';
import { users, type NewUser, type User } from '#/database/schema';
import { DuplicateUserError } from '#/user/user.errors';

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

  /** The user and the token version their access tokens must carry. */
  async findTokenOwner(
    id: string,
  ): Promise<{ user: User; tokenVersion: number } | null> {
    const [row] = await this.db
      .select({ user: publicColumns, tokenVersion: users.tokenVersion })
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
