import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

// The last migration before companies (S1/S2): a database deployed before
// them has run exactly these.
const LAST_BEFORE_COMPANIES = '20261206000918_add_roles';

// Upgrading a database that already ran the old migrations: the global admin
// role becomes the platform admin flag, and the global roles, which belong to
// no company, are removed before roles.company_id becomes required.
// Each test replays every migration on a fresh PGlite, the first one cold:
// under a full parallel run that takes longer than the default 5 s.
describe('migrations: upgrade to companies', { timeout: 30_000 }, () => {
  let client: PGlite;
  let oldMigrations: string;

  beforeAll(() => {
    oldMigrations = mkdtempSync(join(tmpdir(), 'old-migrations-'));
    for (const name of readdirSync('./drizzle')) {
      if (name <= LAST_BEFORE_COMPANIES) {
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

  it('makes the old admins platform admins and drops the global roles', async () => {
    const db = drizzle({ client });
    await migrate(db, { migrationsFolder: oldMigrations });
    await client.exec(`
      INSERT INTO users (email, name, username, password, verified)
      VALUES ('root@example.com', 'Root', 'root', 'x', true),
             ('ana@example.com', 'Ana', 'ana', 'x', true);
      INSERT INTO roles (name) VALUES ('viewer');
      INSERT INTO role_permissions (role_id, permission)
        SELECT id, 'users.view' FROM roles WHERE name = 'viewer';
      INSERT INTO user_roles (user_id, role_id)
        SELECT u.id, r.id FROM users u, roles r
        WHERE (u.username = 'root' AND r.name = 'admin')
           OR (u.username = 'ana' AND r.name = 'viewer');
    `);

    await migrate(db, { migrationsFolder: './drizzle' });

    expect(
      await rows(
        'SELECT username, is_platform_admin FROM users ORDER BY username',
      ),
    ).toEqual([
      { username: 'ana', is_platform_admin: false },
      { username: 'root', is_platform_admin: true },
    ]);
    expect(await rows('SELECT * FROM roles')).toEqual([]);
    expect(await rows('SELECT * FROM role_permissions')).toEqual([]);
    expect(await rows("SELECT to_regclass('user_roles') AS t")).toEqual([
      { t: null },
    ]);
    const [{ count }] = await rows<{ count: number }>(
      'SELECT count(*)::int AS count FROM membership_roles',
    );
    expect(count).toBe(0);
  });

  it('applies every migration on an empty database', async () => {
    const db = drizzle({ client });
    await migrate(db, { migrationsFolder: './drizzle' });

    expect(await rows('SELECT * FROM roles')).toEqual([]);
    await expect(
      db.execute(sql`SELECT is_platform_admin FROM users`),
    ).resolves.toBeDefined();
  });

  // Only the admin role is promoted (not other system roles), unverified
  // holders included, and no other account column changes.
  it('promotes only holders of the admin role and keeps their account data', async () => {
    const db = drizzle({ client });
    await migrate(db, { migrationsFolder: oldMigrations });
    await client.exec(`
      INSERT INTO users (email, name, username, password, verified)
      VALUES ('eva@example.com','Eva','eva','h',false), ('bob@example.com','Bob','bob','h',true);
      INSERT INTO roles (name, is_system) VALUES ('sys2', true);
      INSERT INTO user_roles SELECT u.id, r.id FROM users u, roles r
        WHERE (u.username='eva' AND r.name='admin') OR (u.username='bob' AND r.name='sys2');
    `);
    const cols =
      'id,email,name,username,password,verified,token_version,created_at';
    const before = await rows(`SELECT ${cols} FROM users ORDER BY username`);
    await migrate(db, { migrationsFolder: './drizzle' });
    expect(await rows(`SELECT ${cols} FROM users ORDER BY username`)).toEqual(
      before,
    );
    expect(
      await rows(
        'SELECT username, is_platform_admin FROM users ORDER BY username',
      ),
    ).toEqual([
      { username: 'bob', is_platform_admin: false },
      { username: 'eva', is_platform_admin: true },
    ]);
  });

  // A role can't move to another company while assigned; deleting a user
  // removes their assignments and nulls who created or invited.
  it('keeps an assigned role in its company and nulls creator/inviter of a deleted user', async () => {
    await migrate(drizzle({ client }), { migrationsFolder: './drizzle' });
    await client.exec(`
      INSERT INTO users (email,name,username,password) VALUES ('a@x.com','A','aaa','x');
      INSERT INTO companies (name,slug,created_by) SELECT 'A','acme',id FROM users;
      INSERT INTO companies (name,slug) VALUES ('G','globex');
      INSERT INTO memberships SELECT c.id,u.id,'active' FROM companies c, users u;
      INSERT INTO roles (company_id,name) SELECT id,'X' FROM companies WHERE slug='acme';
      INSERT INTO membership_roles SELECT r.company_id,u.id,r.id FROM roles r, users u;
      INSERT INTO invitations (company_id,email,token_hash,invited_by,expires_at)
        SELECT c.id,'n@x.com','t',u.id,now() FROM companies c, users u WHERE c.slug='globex';
    `);
    await expect(
      client.query(
        `UPDATE roles SET company_id=(SELECT id FROM companies WHERE slug='globex')`,
      ),
    ).rejects.toMatchObject({ code: '23503' });
    await client.exec(`DELETE FROM users`);
    expect(
      await rows(`SELECT created_by FROM companies WHERE slug='acme'`),
    ).toEqual([{ created_by: null }]);
    expect(await rows('SELECT invited_by FROM invitations')).toEqual([
      { invited_by: null },
    ]);
    expect(
      await rows('SELECT count(*)::int AS n FROM membership_roles'),
    ).toEqual([{ n: 0 }]);
  });
});
