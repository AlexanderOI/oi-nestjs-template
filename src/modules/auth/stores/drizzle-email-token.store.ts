import { Injectable } from '@nestjs/common';
import {
  AuthenticationStorage,
  type EmailTokenPurpose,
  type EmailTokenRecord,
  type EmailTokenStore,
} from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, inArray, lte } from 'drizzle-orm';
import type { Database, Executor } from '#/database';
import { emailTokens } from '#/modules/auth/auth.schema';

// The package's purposes, plus the app's own email change links.
export type StoredEmailTokenPurpose = EmailTokenPurpose | 'email-change';
export type StoredEmailToken<
  P extends StoredEmailTokenPurpose = StoredEmailTokenPurpose,
> = Omit<EmailTokenRecord, 'purpose'> & { purpose: P };

@Injectable()
export class DrizzleEmailTokenStore implements EmailTokenStore {
  // Anyone can ask for a reset link, so the table has to stay bounded.
  maxPending = 10_000;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ emailTokens: this });
  }

  async saveEmailToken(
    record: StoredEmailToken,
    db: Executor = this.db,
  ): Promise<void> {
    await db
      .insert(emailTokens)
      .values({ ...record, fingerprint: record.fingerprint ?? null });
    await db
      .delete(emailTokens)
      .where(lte(emailTokens.expiresAt, record.createdAt));
    await db
      .delete(emailTokens)
      .where(
        inArray(
          emailTokens.id,
          db
            .select({ id: emailTokens.id })
            .from(emailTokens)
            .orderBy(desc(emailTokens.expiresAt))
            .offset(this.maxPending),
        ),
      );
  }

  // DELETE … RETURNING: of concurrent calls, only one gets the row.
  // In `db`'s transaction, a rollback gives the token back.
  async consumeEmailToken<P extends StoredEmailTokenPurpose>(
    id: string,
    purpose: P,
    db: Executor = this.db,
  ): Promise<StoredEmailToken<P> | undefined> {
    const [row] = await db
      .delete(emailTokens)
      .where(and(eq(emailTokens.id, id), eq(emailTokens.purpose, purpose)))
      .returning();
    if (!row) return undefined;

    const { fingerprint, ...record } = row;
    return { ...record, purpose, ...(fingerprint ? { fingerprint } : {}) };
  }

  async deleteUserEmailTokens(
    userId: string,
    purpose: StoredEmailTokenPurpose,
    db: Executor = this.db,
  ): Promise<void> {
    await db
      .delete(emailTokens)
      .where(
        and(eq(emailTokens.userId, userId), eq(emailTokens.purpose, purpose)),
      );
  }
}
