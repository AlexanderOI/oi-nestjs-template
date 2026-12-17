import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Database, Executor, Transaction } from '#/database';
import { isUniqueViolation } from '#/platform/database/errors';
import { users, type NewUser, type User } from '#/modules/user/user.schema';
import {
  DuplicateUserError,
  UsernameTakenError,
} from '#/modules/user/user.errors';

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

  async create(data: NewUser, db: Executor = this.db): Promise<User> {
    try {
      const [user] = await db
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

  // ON CONFLICT DO NOTHING: a taken email or username gives null without
  // aborting `tx`.
  async createIfAbsent(
    data: NewUser,
    tx: Transaction,
  ): Promise<{ user: User; tokenVersion: number } | null> {
    const [row] = await tx
      .insert(users)
      .values(data)
      .onConflictDoNothing()
      .returning({ ...publicColumns, tokenVersion: users.tokenVersion });

    if (!row) return null;

    const { tokenVersion, ...user } = row;

    return { user, tokenVersion };
  }

  async findIdByEmail(
    email: string,
    db: Executor = this.db,
  ): Promise<string | null> {
    const [row] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email));

    return row?.id ?? null;
  }

  async usernamesStartingWith(prefix: string): Promise<Set<string>> {
    const rows = await this.db
      .select({ username: users.username })
      .from(users)
      .where(sql`starts_with(${users.username}, ${prefix})`);

    return new Set(rows.map((row) => row.username));
  }

  async lockForUpdate(id: string, tx: Transaction): Promise<void> {
    await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, id))
      .for('update');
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
      .where(and(eq(users.id, id), isNull(users.deletedAt)));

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
      .where(and(eq(users.email, email), isNull(users.deletedAt)));

    return row ?? null;
  }

  async findPassword(id: string): Promise<string | null> {
    const [row] = await this.db
      .select({ password: users.password })
      .from(users)
      .where(and(eq(users.id, id), isNull(users.deletedAt)));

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

  async changeEmail(
    id: string,
    email: string,
    tx: Transaction,
  ): Promise<{ previousEmail: string; tokenVersion: number } | null> {
    const [current] = await tx
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, id))
      .for('update');

    if (!current) return null;

    try {
      const [row] = await tx
        .update(users)
        .set({
          email,
          verified: true,
          tokenVersion: sql`${users.tokenVersion} + 1`,
        })
        .where(eq(users.id, id))
        .returning({ tokenVersion: users.tokenVersion });

      return { previousEmail: current.email, tokenVersion: row.tokenVersion };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new DuplicateUserError({ cause: error });
      }

      throw error;
    }
  }

  async updateProfile(
    id: string,
    changes: Partial<Pick<NewUser, 'name' | 'username'>>,
  ): Promise<User | null> {
    try {
      const [user] = await this.db
        .update(users)
        .set(changes)
        .where(eq(users.id, id))
        .returning(publicColumns);

      return user ?? null;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new UsernameTakenError({ cause: error });
      }

      throw error;
    }
  }

  async replaceAvatar(
    id: string,
    avatar: string,
  ): Promise<{ user: User; previous: string }> {
    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select({ avatar: users.avatar })
        .from(users)
        .where(eq(users.id, id))
        .for('update');

      const [user] = await tx
        .update(users)
        .set({ avatar })
        .where(eq(users.id, id))
        .returning(publicColumns);

      return { user, previous: current.avatar };
    });
  }

  // Keeps the row and the name; frees the email and the username (the
  // replacements are outside what sign-up accepts), leaves a password no
  // input verifies, and bumps the token version so every access token dies.
  // Answers the avatar key it removed.
  async softDelete(id: string, tx: Transaction): Promise<{ avatar: string }> {
    const [current] = await tx
      .select({ avatar: users.avatar })
      .from(users)
      .where(eq(users.id, id))
      .for('update');

    await tx
      .update(users)
      .set({
        email: `deleted+${id}@invalid`,
        username: `deleted-${id}`,
        password: '',
        avatar: '',
        verified: false,
        tokenVersion: sql`${users.tokenVersion} + 1`,
        deletedAt: sql`now()`,
      })
      .where(eq(users.id, id));

    return { avatar: current.avatar };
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
