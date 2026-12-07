import { PGlite } from '@electric-sql/pglite';
import type { AuthenticationStorage } from '@nestjs/authentication';
import { authenticationStoreContract } from '@nestjs/authentication/testing';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { DrizzleEmailTokenStore } from '#/auth/stores/drizzle-email-token.store';
import type { Database } from '#/database/database';
import { relations } from '#/database/relations';
import { emailTokens } from '#/database/schema';

// @nestjs/authentication's own rules for an email token store (single use,
// purpose, per-user deletes, bounded size, concurrent consumes), run against
// this store on PostgreSQL (PGlite).
describe('DrizzleEmailTokenStore', () => {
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

  const createStore = (maxPending?: number) => {
    const store = new DrizzleEmailTokenStore(
      db as unknown as Database,
      storage,
    );
    if (maxPending) store.maxPending = maxPending;
    return store;
  };

  describe('contract', () => {
    // Ids are unique per case, so the cases can share one database.
    const cases = authenticationStoreContract(
      () => ({ emailTokens: createStore() }),
      { contracts: ['emailTokens'], concurrent: true },
    );

    it.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) =>
      c.run(),
    );
  });

  describe('cap', () => {
    // The cap cases count rows, so each one starts on an empty table.
    const cases = authenticationStoreContract(
      async () => {
        await db.delete(emailTokens);
        return { emailTokens: createStore(3) };
      },
      { contracts: ['emailTokens'], maxPending: 3 },
    ).filter((c) => /pending|cap|most/i.test(c.name));

    it('has cap cases', () => {
      expect(cases.length).toBeGreaterThan(0);
    });

    it.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) =>
      c.run(),
    );
  });
});
