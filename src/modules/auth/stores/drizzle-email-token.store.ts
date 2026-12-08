import { Injectable } from '@nestjs/common';
import {
  AuthenticationStorage,
  type EmailTokenPurpose,
  type EmailTokenRecord,
  type EmailTokenStore,
} from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, inArray, lte } from 'drizzle-orm';
import type { Database } from '#/platform/database/database';
import { emailTokens } from '#/platform/database/schema';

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

  async saveEmailToken(record: EmailTokenRecord): Promise<void> {
    await this.db
      .insert(emailTokens)
      .values({ ...record, fingerprint: record.fingerprint ?? null });
    await this.db
      .delete(emailTokens)
      .where(lte(emailTokens.expiresAt, record.createdAt));
    await this.db
      .delete(emailTokens)
      .where(
        inArray(
          emailTokens.id,
          this.db
            .select({ id: emailTokens.id })
            .from(emailTokens)
            .orderBy(desc(emailTokens.expiresAt))
            .offset(this.maxPending),
        ),
      );
  }

  // DELETE … RETURNING: of concurrent calls, only one gets the row.
  async consumeEmailToken(
    id: string,
    purpose: EmailTokenPurpose,
  ): Promise<EmailTokenRecord | undefined> {
    const [row] = await this.db
      .delete(emailTokens)
      .where(and(eq(emailTokens.id, id), eq(emailTokens.purpose, purpose)))
      .returning();
    if (!row) return undefined;

    const { fingerprint, ...record } = row;
    return { ...record, ...(fingerprint ? { fingerprint } : {}) };
  }

  async deleteUserEmailTokens(
    userId: string,
    purpose: EmailTokenPurpose,
  ): Promise<void> {
    await this.db
      .delete(emailTokens)
      .where(
        and(eq(emailTokens.userId, userId), eq(emailTokens.purpose, purpose)),
      );
  }
}
