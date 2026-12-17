import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

// The last migration before users.deleted_at (frontend-readiness T8): a
// database deployed before it has run exactly these.
const LAST_BEFORE_DELETED_AT = '20261217184841_backfill_bound_memberships';

// The column is added while the previous version still serves: existing
// accounts stay live (deleted_at null) and the previous version's inserts,
// which do not know the column, keep working.
describe('migrations: users.deleted_at', { timeout: 30_000 }, () => {
  let client: PGlite;
  let oldMigrations: string;

  beforeAll(() => {
    oldMigrations = mkdtempSync(join(tmpdir(), 'old-migrations-'));
    for (const name of readdirSync('./drizzle')) {
      if (name <= LAST_BEFORE_DELETED_AT) {
        cpSync(join('./drizzle', name), join(oldMigrations, name), {
          recursive: true,
        });
      }
    }
  });

  afterAll(() => {
    rmSync(oldMigrations, { recursive: true, force: true });
  });

  beforeEach(() => {
    client = new PGlite();
  });

  afterEach(async () => {
    await client.close();
  });

  const rows = async <T>(query: string) =>
    (await client.query<T>(query)).rows;

  it('leaves existing accounts live and accepts inserts of the previous version', async () => {
    const db = drizzle({ client });
    await migrate(db, { migrationsFolder: oldMigrations });
    await client.exec(`
      INSERT INTO users (email, name, username, password)
      VALUES ('before@example.com', 'before', 'before', 'x');
    `);

    await migrate(db, { migrationsFolder: './drizzle' });
    await client.exec(`
      INSERT INTO users (email, name, username, password)
      VALUES ('after@example.com', 'after', 'after', 'x');
    `);

    expect(
      await rows('SELECT username, deleted_at FROM users ORDER BY username'),
    ).toEqual([
      { username: 'after', deleted_at: null },
      { username: 'before', deleted_at: null },
    ]);
  });
});
