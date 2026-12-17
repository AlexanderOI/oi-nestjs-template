import {
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

// The last migration before the slug history (frontend-readiness T7b): a
// database deployed before it has run exactly these.
const LAST_BEFORE_SLUG_HISTORY = '20261217123527_list_sort_indexes';

// Upgrading: every existing company's current slug is reserved for it, and
// every company gets an empty logo.
describe('migrations: company slug history', { timeout: 30_000 }, () => {
  let client: PGlite;
  let oldMigrations: string;

  beforeAll(() => {
    oldMigrations = mkdtempSync(join(tmpdir(), 'old-migrations-'));
    for (const name of readdirSync('./drizzle')) {
      if (name <= LAST_BEFORE_SLUG_HISTORY) {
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

  it('reserves the current slug of every existing company and gives each an empty logo', async () => {
    const db = drizzle({ client });
    await migrate(db, { migrationsFolder: oldMigrations });
    await client.exec(`
      INSERT INTO companies (name, slug, created_at)
      VALUES ('Acme', 'acme', '2026-01-01T00:00:00Z'),
             ('Globex', 'globex', '2026-02-01T00:00:00Z');
    `);

    await migrate(db, { migrationsFolder: './drizzle' });

    expect(
      await rows(`
        SELECT s.slug, s.company_id = c.id AS own, s.created_at = c.created_at AS since_created
        FROM company_slugs s JOIN companies c ON c.slug = s.slug
        ORDER BY s.slug
      `),
    ).toEqual([
      { slug: 'acme', own: true, since_created: true },
      { slug: 'globex', own: true, since_created: true },
    ]);
    expect(await rows('SELECT count(*)::int AS n FROM company_slugs')).toEqual([
      { n: 2 },
    ]);
    expect(await rows('SELECT slug, logo FROM companies ORDER BY slug')).toEqual([
      { slug: 'acme', logo: '' },
      { slug: 'globex', logo: '' },
    ]);
  });

  it('reserves each slug once however many times the backfill and the migrations run', async () => {
    const db = drizzle({ client });
    await migrate(db, { migrationsFolder: oldMigrations });
    await client.exec(`
      INSERT INTO companies (name, slug)
      VALUES ('Acme', 'acme'), ('Globex', 'globex'), ('Initech', 'initech');
    `);
    await migrate(db, { migrationsFolder: './drizzle' });
    const backfill = readFileSync(
      './drizzle/20261217162350_backfill_company_slugs/migration.sql',
      'utf8',
    );

    await client.exec(backfill);
    await client.exec(backfill);
    await migrate(db, { migrationsFolder: './drizzle' });

    expect(
      await rows(`
        SELECT s.slug, s.company_id = c.id AS own
        FROM company_slugs s JOIN companies c ON c.slug = s.slug
        ORDER BY s.slug
      `),
    ).toEqual([
      { slug: 'acme', own: true },
      { slug: 'globex', own: true },
      { slug: 'initech', own: true },
    ]);
    expect(await rows('SELECT count(*)::int AS n FROM company_slugs')).toEqual([
      { n: 3 },
    ]);
  });

  it('keeps the statements of the previous version working: an insert without logo and a plain slug update', async () => {
    await migrate(drizzle({ client }), { migrationsFolder: './drizzle' });

    await client.exec(`
      INSERT INTO companies (name, slug) VALUES ('Old', 'old-version');
      UPDATE companies SET slug = 'old-version-renamed' WHERE slug = 'old-version';
    `);

    expect(await rows('SELECT name, slug, logo FROM companies')).toEqual([
      { name: 'Old', slug: 'old-version-renamed', logo: '' },
    ]);
  });

  it('refuses a slug reserved twice and removes the reservations with their company', async () => {
    await migrate(drizzle({ client }), { migrationsFolder: './drizzle' });
    await client.exec(`
      INSERT INTO companies (name, slug) VALUES ('A', 'acme'), ('B', 'globex');
      INSERT INTO company_slugs (slug, company_id)
        SELECT 'acme-old', id FROM companies WHERE slug = 'acme';
    `);

    await expect(
      client.query(
        `INSERT INTO company_slugs (slug, company_id) SELECT 'acme-old', id FROM companies WHERE slug = 'globex'`,
      ),
    ).rejects.toMatchObject({ code: '23505' });
    await client.exec(`DELETE FROM companies WHERE slug = 'acme'`);
    expect(await rows('SELECT count(*)::int AS n FROM company_slugs')).toEqual([
      { n: 0 },
    ]);
  });
});
