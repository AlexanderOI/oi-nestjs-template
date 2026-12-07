import { PGlite } from '@electric-sql/pglite';
import type { AuthenticationStorage } from '@nestjs/authentication';
import { authenticationStoreContract } from '@nestjs/authentication/testing';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { DrizzleRefreshTokenStore } from '#/auth/stores/drizzle-refresh-token.store';
import type { Database } from '#/database/database';
import { relations } from '#/database/relations';

// @nestjs/authentication's own rules for a refresh-token store (rotation,
// reuse detection, family revocation, concurrent calls), run against this
// store on PostgreSQL (PGlite).
describe('DrizzleRefreshTokenStore', () => {
  const client = new PGlite();
  const db = drizzle({ client, relations });
  const storage = {
    registerSource: () => {},
  } as unknown as AuthenticationStorage;

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: './drizzle' });
  });

  afterAll(async () => {
    await client.close();
  });

  const createStore = () =>
    new DrizzleRefreshTokenStore(db as unknown as Database, storage);

  const cases = authenticationStoreContract(
    // Ids are unique per case, so the cases can share one database.
    () => ({ refreshTokens: createStore() }),
    { contracts: ['refreshTokens'], concurrent: true },
  );

  it.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => c.run());

  it('drops expired families and their revocation when saving', async () => {
    const store = createStore();
    const at = (ms: number) => new Date(Date.now() + ms);
    const token = (
      id: string,
      familyId: string,
      createdAt: Date,
      end: Date,
    ) => ({
      id,
      familyId,
      userId: 'sweep-user',
      createdAt,
      expiresAt: end,
      familyExpiresAt: end,
    });

    // Valid when saved, expired by the time the next token is saved.
    await store.saveRefreshToken(
      token('sweep-old', 'sweep-old-family', at(-2000), at(-1000)),
    );
    await store.revokeRefreshTokenFamily('sweep-old-family');
    await expect(
      store.isRefreshTokenFamilyRevoked('sweep-old-family'),
    ).resolves.toBe(true);

    await store.saveRefreshToken(
      token('sweep-new', 'sweep-new-family', at(0), at(60_000)),
    );

    await expect(store.getRefreshToken('sweep-old')).resolves.toBeUndefined();
    await expect(
      store.isRefreshTokenFamilyRevoked('sweep-old-family'),
    ).resolves.toBe(false);
    await expect(store.getRefreshToken('sweep-new')).resolves.toBeDefined();
  });
});
