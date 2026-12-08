import { Injectable } from '@nestjs/common';
import {
  AuthenticationStorage,
  type RefreshTokenRecord,
  type RefreshTokenStore,
} from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, inArray, isNull, lte, notInArray } from 'drizzle-orm';
import type { Database } from '#/platform/database/database';
import { refreshTokens, revokedRefreshTokenFamilies } from '#/platform/database/schema';

@Injectable()
export class DrizzleRefreshTokenStore implements RefreshTokenStore {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ refreshTokens: this });
  }

  async getRefreshToken(id: string): Promise<RefreshTokenRecord | undefined> {
    const [row] = await this.db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.id, id));
    if (!row) return undefined;

    // The store contract wants optional fields absent, not null.
    const { usedAt, claims, ...record } = row;
    return {
      ...record,
      ...(usedAt ? { usedAt } : {}),
      ...(claims ? { claims } : {}),
    };
  }

  async saveRefreshToken(record: RefreshTokenRecord): Promise<void> {
    await this.db.insert(refreshTokens).values({
      ...record,
      usedAt: record.usedAt ?? null,
      claims: record.claims ?? null,
    });
    await this.sweep(record.createdAt);
  }

  // Single conditional write, so concurrent calls can't both succeed.
  async markRefreshTokenUsed(id: string, at: Date): Promise<boolean> {
    const updated = await this.db
      .update(refreshTokens)
      .set({ usedAt: at })
      .where(and(eq(refreshTokens.id, id), isNull(refreshTokens.usedAt)))
      .returning({ id: refreshTokens.id });
    return updated.length > 0;
  }

  async revokeRefreshTokenFamily(familyId: string): Promise<void> {
    await this.db
      .insert(revokedRefreshTokenFamilies)
      .values({ familyId })
      .onConflictDoNothing();
  }

  async isRefreshTokenFamilyRevoked(familyId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ familyId: revokedRefreshTokenFamilies.familyId })
      .from(revokedRefreshTokenFamilies)
      .where(eq(revokedRefreshTokenFamilies.familyId, familyId));
    return row !== undefined;
  }

  async revokeUserRefreshTokens(userId: string): Promise<void> {
    await this.db
      .insert(revokedRefreshTokenFamilies)
      .select(
        this.db
          .selectDistinct({ familyId: refreshTokens.familyId })
          .from(refreshTokens)
          .where(eq(refreshTokens.userId, userId)),
      )
      .onConflictDoNothing();
  }

  private async sweep(now: Date): Promise<void> {
    const expired = await this.db
      .delete(refreshTokens)
      .where(lte(refreshTokens.familyExpiresAt, now))
      .returning({ familyId: refreshTokens.familyId });
    if (expired.length === 0) return;

    const familyIds = [...new Set(expired.map((row) => row.familyId))];
    await this.db.delete(revokedRefreshTokenFamilies).where(
      and(
        inArray(revokedRefreshTokenFamilies.familyId, familyIds),
        // A family with tokens left keeps its revocation.
        notInArray(
          revokedRefreshTokenFamilies.familyId,
          this.db
            .select({ familyId: refreshTokens.familyId })
            .from(refreshTokens)
            .where(inArray(refreshTokens.familyId, familyIds)),
        ),
      ),
    );
  }
}
