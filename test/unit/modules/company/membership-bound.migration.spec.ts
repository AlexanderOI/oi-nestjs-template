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

// The last migration before memberships.bound (frontend-readiness T6): a
// database deployed before it has run exactly these.
const LAST_BEFORE_BOUND = '20261217162350_backfill_company_slugs';

const backfillFolder = () => {
  const folder = readdirSync('./drizzle').find((name) =>
    name.endsWith('_backfill_bound_memberships'),
  );
  if (!folder) throw new Error('No backfill_bound_memberships migration');
  return join('./drizzle', folder);
};

// Upgrading: an account that created no company and belongs to exactly one is
// taken as created by that company's invitation, so it cannot leave it. An
// `invited` membership is not a membership yet: it neither counts nor is bound.
// A platform admin comes from admin:create, never from an invitation.
describe('migrations: bound memberships', { timeout: 30_000 }, () => {
  let client: PGlite;
  let oldMigrations: string;

  beforeAll(() => {
    oldMigrations = mkdtempSync(join(tmpdir(), 'old-migrations-'));
    for (const name of readdirSync('./drizzle')) {
      if (name <= LAST_BEFORE_BOUND) {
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

  // creator: signed up (created Personal) and joined Acme. invited: created
  // by Acme's invitation, member of Acme only. twice: no company created,
  // member of Acme and Globex. pending: no company created, active in Acme and
  // invited to Globex. root: a platform admin (admin:create) who joined Acme
  // only. onlyinvited: only invited to Globex. disabledonly: created by
  // Globex's invitation and deactivated there since.
  const seedOldVersion = async () => {
    await client.exec(`
      INSERT INTO users (email, name, username, password)
      VALUES ('creator@example.com', 'creator', 'creator', 'x'),
             ('invited@example.com', 'invited', 'invited', 'x'),
             ('twice@example.com', 'twice', 'twice', 'x'),
             ('pending@example.com', 'pending', 'pending', 'x'),
             ('onlyinvited@example.com', 'onlyinvited', 'onlyinvited', 'x'),
             ('disabledonly@example.com', 'disabledonly', 'disabledonly', 'x');
      INSERT INTO users (email, name, username, password, is_platform_admin)
      VALUES ('root@example.com', 'root', 'root', 'x', true);
      INSERT INTO companies (name, slug, created_by)
        SELECT 'Personal', 'personal', id FROM users WHERE username = 'creator';
      INSERT INTO companies (name, slug) VALUES ('Acme', 'acme'), ('Globex', 'globex');
      INSERT INTO memberships (company_id, user_id, status)
        SELECT c.id, u.id, m.status
        FROM (VALUES ('personal', 'creator', 'active'),
                     ('acme', 'creator', 'active'),
                     ('acme', 'invited', 'active'),
                     ('acme', 'twice', 'active'),
                     ('globex', 'twice', 'disabled'),
                     ('acme', 'pending', 'active'),
                     ('globex', 'pending', 'invited'),
                     ('acme', 'root', 'active'),
                     ('globex', 'onlyinvited', 'invited'),
                     ('globex', 'disabledonly', 'disabled')) AS m(slug, username, status)
        JOIN companies c ON c.slug = m.slug
        JOIN users u ON u.username = m.username;
    `);
  };

  const bound = () =>
    rows(`
      SELECT c.slug, u.username, m.bound
      FROM memberships m
      JOIN companies c ON c.id = m.company_id
      JOIN users u ON u.id = m.user_id
      ORDER BY u.username, c.slug
    `);

  const expected = [
    { slug: 'acme', username: 'creator', bound: false },
    { slug: 'personal', username: 'creator', bound: false },
    { slug: 'globex', username: 'disabledonly', bound: true },
    { slug: 'acme', username: 'invited', bound: true },
    { slug: 'globex', username: 'onlyinvited', bound: false },
    { slug: 'acme', username: 'pending', bound: true },
    { slug: 'globex', username: 'pending', bound: false },
    { slug: 'acme', username: 'root', bound: false },
    { slug: 'acme', username: 'twice', bound: false },
    { slug: 'globex', username: 'twice', bound: false },
  ];

  it('marks bound only the single membership of an account that created no company', async () => {
    const db = drizzle({ client });
    await migrate(db, { migrationsFolder: oldMigrations });
    await seedOldVersion();

    await migrate(db, { migrationsFolder: './drizzle' });

    expect(await bound()).toEqual(expected);
  });

  it('gives the same result however many times the backfill runs', async () => {
    const db = drizzle({ client });
    await migrate(db, { migrationsFolder: oldMigrations });
    await seedOldVersion();
    await migrate(db, { migrationsFolder: './drizzle' });
    const backfill = readFileSync(join(backfillFolder(), 'migration.sql'), 'utf8');

    await client.exec(backfill);
    await client.exec(backfill);
    await migrate(db, { migrationsFolder: './drizzle' });

    expect(await bound()).toEqual(expected);
  });

  it('keeps the statements of the previous version working: a membership insert without bound', async () => {
    await migrate(drizzle({ client }), { migrationsFolder: './drizzle' });

    await client.exec(`
      INSERT INTO users (email, name, username, password) VALUES ('old@example.com', 'old', 'old', 'x');
      INSERT INTO companies (name, slug) VALUES ('Old', 'old');
      INSERT INTO memberships (company_id, user_id, status)
        SELECT c.id, u.id, 'active' FROM companies c, users u;
    `);

    expect(await rows('SELECT status, bound FROM memberships')).toEqual([
      { status: 'active', bound: false },
    ]);
  });
});
