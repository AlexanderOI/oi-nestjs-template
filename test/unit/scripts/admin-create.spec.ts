import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { PasswordHasher } from '@nestjs/authentication';
import { DrizzleQueryError, eq, sql } from 'drizzle-orm';
import { drizzle as nodePgDrizzle } from 'drizzle-orm/node-postgres';
import { drizzle } from 'drizzle-orm/pglite';
import pg from 'pg';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { relations } from '#/database';
import { roles, userRoles, users } from '#/schema';
import { errorMessage, runAdminCreate } from '../../../scripts/admin-create.js';

// Resolved from this file, so the test passes from any working directory.
const root = resolve(import.meta.dirname, '../../..');
const script = resolve(root, 'scripts/admin-create.ts');
const usage =
  'Usage: ADMIN_EMAIL=<email> [ADMIN_NAME=<name>] [ADMIN_USERNAME=<username>] bun run admin:create';

// Runs the real CLI. These cases fail before the script opens the database,
// so no PostgreSQL is needed.
function spawnScript(env: Record<string, string>) {
  // The ADMIN_* variables of the shell running the tests must not leak in.
  const inherited = { ...process.env };
  delete inherited.ADMIN_EMAIL;
  delete inherited.ADMIN_NAME;
  delete inherited.ADMIN_USERNAME;
  return spawnSync('bun', [script], {
    cwd: root,
    encoding: 'utf8',
    env: { ...inherited, ...env },
    shell: process.platform === 'win32',
  });
}

// Spawning bun and loading the script's imports can take seconds on a cold start.
describe('scripts/admin-create.ts (CLI)', { timeout: 30_000 }, () => {
  it('prints its usage and exits 1 without ADMIN_EMAIL', () => {
    const result = spawnScript({});

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr.trim()).toBe(usage);
  });

  it('refuses an invalid ADMIN_EMAIL with exit 1', () => {
    const result = spawnScript({ ADMIN_EMAIL: 'not-an-email' });

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr.trim()).toBe('Invalid ADMIN_EMAIL: not-an-email');
  });
});

describe('runAdminCreate', () => {
  let client: PGlite;
  let db: ReturnType<typeof drizzle<typeof relations>>;
  // Cheap scrypt cost; the hash is self-describing, so any hasher verifies it.
  const hasher = new PasswordHasher({ logN: 10 });

  beforeEach(async () => {
    client = new PGlite();
    db = drizzle({ client, relations });
    await migrate(db, { migrationsFolder: './drizzle' });
  });

  afterEach(async () => {
    await client.close();
  });

  async function run(env: Record<string, string | undefined>) {
    const out: string[] = [];
    const err: string[] = [];
    const openDb = vi.fn(() => ({ db, close: async () => {} }));
    const code = await runAdminCreate(env, openDb, hasher, {
      log: (message: string) => out.push(message),
      error: (message: string) => err.push(message),
    });
    return { code, out, err, openDb };
  }

  const adminRoleId = async () => {
    const [role] = await db
      .select({ id: roles.id })
      .from(roles)
      .where(eq(roles.name, 'admin'));
    return role.id;
  };

  const countRows = async () => ({
    users: (await db.select().from(users)).length,
    userRoles: (await db.select().from(userRoles)).length,
  });

  describe('creating the admin (S5)', () => {
    it('creates a verified user with the admin role and prints the password once', async () => {
      const { code, out, err } = await run({
        ADMIN_EMAIL: '  Ana@Example.COM ',
        ADMIN_NAME: 'Ana',
      });

      expect(code).toBe(0);
      expect(err).toEqual([]);
      expect(out).toHaveLength(1);
      const match = /^Password \(shown only once\): (\S+)$/m.exec(out[0]);
      expect(match).not.toBeNull();
      const password = match![1];
      expect(password).toMatch(/^[A-Za-z0-9_-]{24,}$/);
      expect(out[0]).toBe(
        [
          'Created the admin ana@example.com (username ana).',
          `Password (shown only once): ${password}`,
          'Sign in and change it now with POST /auth/change-password.',
        ].join('\n'),
      );

      const [user] = await db
        .select()
        .from(users)
        .where(eq(users.email, 'ana@example.com'));
      expect(user).toMatchObject({
        name: 'Ana',
        username: 'ana',
        verified: true,
      });
      expect(user.password).not.toContain(password);
      await expect(hasher.verify(password, user.password)).resolves.toBe(true);
      expect(
        await db.select().from(userRoles).where(eq(userRoles.userId, user.id)),
      ).toEqual([{ userId: user.id, roleId: await adminRoleId() }]);
    });

    it('defaults the name to Admin and takes ADMIN_USERNAME when given', async () => {
      const { code } = await run({
        ADMIN_EMAIL: 'boss@example.com',
        ADMIN_USERNAME: ' Root_Admin ',
      });

      expect(code).toBe(0);
      const [user] = await db
        .select()
        .from(users)
        .where(eq(users.email, 'boss@example.com'));
      expect(user).toMatchObject({ name: 'Admin', username: 'root_admin' });
    });

    it('generates a different password on each creation', async () => {
      const first = await run({ ADMIN_EMAIL: 'one@example.com' });
      const second = await run({ ADMIN_EMAIL: 'two@example.com' });

      const password = (out: string[]) =>
        /^Password \(shown only once\): (\S+)$/m.exec(out[0])![1];
      expect(password(first.out)).not.toBe(password(second.out));
    });
  });

  describe('running it again (S6)', () => {
    it('leaves an existing admin unchanged and prints no password', async () => {
      await run({ ADMIN_EMAIL: 'ana@example.com', ADMIN_NAME: 'Ana' });
      const [before] = await db.select().from(users);

      const { code, out, err } = await run({
        ADMIN_EMAIL: 'ana@example.com',
        ADMIN_NAME: 'Other',
        ADMIN_USERNAME: 'other',
      });

      expect(code).toBe(0);
      expect(err).toEqual([]);
      expect(out).toEqual([
        'ana@example.com already exists and already had the role admin; nothing else was changed.',
      ]);
      expect(await db.select().from(users)).toEqual([before]);
      expect(await countRows()).toEqual({ users: 1, userRoles: 1 });
    });

    it('gives an existing verified user the admin role without touching the account', async () => {
      await db.insert(users).values({
        email: 'eva@example.com',
        name: 'Eva',
        username: 'eva',
        password: 'existing-hash',
        verified: true,
      });
      const [before] = await db.select().from(users);

      const { code, out, err } = await run({ ADMIN_EMAIL: 'eva@example.com' });

      expect(code).toBe(0);
      expect(err).toEqual([]);
      expect(out).toEqual([
        'eva@example.com already exists and now has the role admin; nothing else was changed.',
      ]);
      expect(await db.select().from(users)).toEqual([before]);
      expect(await db.select().from(userRoles)).toEqual([
        { userId: before.id, roleId: await adminRoleId() },
      ]);
    });

    // Anyone may sign up with the admin's email before the script runs; only an
    // account that proved it owns the inbox gets every permission.
    it('refuses to promote an existing unverified user and writes nothing', async () => {
      await db.insert(users).values({
        email: 'eva@example.com',
        name: 'Eva',
        username: 'eva',
        password: 'existing-hash',
      });
      const [before] = await db.select().from(users);

      const { code, out, err } = await run({ ADMIN_EMAIL: 'eva@example.com' });

      expect(code).toBe(1);
      expect(out).toEqual([]);
      expect(err).toEqual([
        'eva@example.com exists but its email is not verified: verify it (or delete the account) before making it admin',
      ]);
      expect(await db.select().from(users)).toEqual([before]);
      expect(await db.select().from(userRoles)).toEqual([]);
    });

    it('refuses an unverified user even when ADMIN_EMAIL differs in case and spacing', async () => {
      await db.insert(users).values({
        email: 'eva@example.com',
        name: 'Eva',
        username: 'eva',
        password: 'h',
      });
      const [before] = await db.select().from(users);

      const { code, out, err } = await run({
        ADMIN_EMAIL: '  EVA@Example.COM ',
      });

      expect(code).toBe(1);
      expect(out).toEqual([]);
      expect(err).toEqual([
        'eva@example.com exists but its email is not verified: verify it (or delete the account) before making it admin',
      ]);
      expect(await db.select().from(users)).toEqual([before]);
      expect(await db.select().from(userRoles)).toEqual([]);
    });
  });

  describe('errors (S7)', () => {
    it('prints the usage without ADMIN_EMAIL and never opens the database', async () => {
      const { code, out, err, openDb } = await run({ ADMIN_EMAIL: '  ' });

      expect(code).toBe(1);
      expect(out).toEqual([]);
      expect(err).toEqual([usage]);
      expect(openDb).not.toHaveBeenCalled();
    });

    it('refuses an invalid email without opening the database', async () => {
      const { code, out, err, openDb } = await run({ ADMIN_EMAIL: 'ana@' });

      expect(code).toBe(1);
      expect(out).toEqual([]);
      expect(err).toEqual(['Invalid ADMIN_EMAIL: ana@']);
      expect(openDb).not.toHaveBeenCalled();
    });

    it('refuses a username taken by another user and writes nothing', async () => {
      await db.insert(users).values({
        email: 'other@example.com',
        name: 'Other',
        username: 'ana',
        password: 'x',
      });

      const { code, out, err } = await run({ ADMIN_EMAIL: 'ana@example.com' });

      expect(code).toBe(1);
      expect(out).toEqual([]);
      expect(err).toEqual([
        'The username ana is already taken by another user: choose another with ADMIN_USERNAME',
      ]);
      expect(await countRows()).toEqual({ users: 1, userRoles: 0 });
    });

    it('asks to migrate when the admin role is missing and writes nothing', async () => {
      await db.delete(roles).where(eq(roles.name, 'admin'));

      const { code, out, err } = await run({ ADMIN_EMAIL: 'ana@example.com' });

      expect(code).toBe(1);
      expect(out).toEqual([]);
      expect(err).toEqual([
        'The admin role does not exist: run bun run db:migrate first',
      ]);
      expect(await countRows()).toEqual({ users: 0, userRoles: 0 });
    });

    // Sign-up's username rule: the default (before the @) must follow it too.
    it.each([
      ['ana.lopez@example.com', 'ana.lopez'],
      ['a@example.com', 'a'],
    ])(
      'refuses the invalid default username of %s and writes nothing',
      async (email, username) => {
        const { code, out, err } = await run({ ADMIN_EMAIL: email });

        expect(code).toBe(1);
        expect(out).toEqual([]);
        expect(err).toEqual([
          `The username ${username} is invalid: 3-30 characters, letters, numbers or _; set ADMIN_USERNAME`,
        ]);
        expect(await countRows()).toEqual({ users: 0, userRoles: 0 });
      },
    );

    it('accepts a dotted email when ADMIN_USERNAME is valid', async () => {
      const { code } = await run({
        ADMIN_EMAIL: 'ana.lopez@example.com',
        ADMIN_USERNAME: 'ana_lopez',
      });

      expect(code).toBe(0);
      expect(await countRows()).toEqual({ users: 1, userRoles: 1 });
    });

    it('refuses an ADMIN_NAME longer than 100 characters', async () => {
      const { code, out, err } = await run({
        ADMIN_EMAIL: 'ana@example.com',
        ADMIN_NAME: 'x'.repeat(101),
      });

      expect(code).toBe(1);
      expect(out).toEqual([]);
      expect(err).toEqual(['ADMIN_NAME is longer than 100 characters']);
      expect(await countRows()).toEqual({ users: 0, userRoles: 0 });
    });

    // The role insert fails after the user insert: the transaction must undo both.
    it('rolls back the user when giving the role fails', async () => {
      await db.execute(
        sql`ALTER TABLE user_roles ADD CONSTRAINT probe_fail CHECK (false) NOT VALID`,
      );

      const { code, out, err } = await run({ ADMIN_EMAIL: 'ana@example.com' });

      expect(code).toBe(1);
      expect(out).toEqual([]);
      expect(err).toHaveLength(1);
      expect(err[0]).toMatch(/^Could not create the admin: .*probe_fail/);
      // The driver's message, not drizzle's: no SQL and no params (password hash).
      expect(err[0]).not.toMatch(/params|scrypt|\$/);
      expect(await countRows()).toEqual({ users: 0, userRoles: 0 });
    });
  });
});

// Drizzle wraps every driver error (node-postgres in production, PGlite in the
// tests above) in a DrizzleQueryError whose message holds the SQL, and the
// params (the password hash among them) when paramsInErrors is on.
describe('errorMessage', () => {
  const query = 'insert into "users" (...) values ($1, $2)';
  const params = ['ana@example.com', '$scrypt$ln=17,r=8,p=1$secret-hash'];

  it('shows the driver cause of a query error, never the query or its params', () => {
    const error = new DrizzleQueryError(
      query,
      params,
      new Error(
        'duplicate key value violates unique constraint "users_email_key"',
      ),
    );

    expect(errorMessage(error)).toBe(
      'Could not create the admin: duplicate key value violates unique constraint "users_email_key"',
    );
  });

  it('hides a query error that has no cause', () => {
    const message = errorMessage(new DrizzleQueryError(query, params));

    expect(message).toBe(
      'Could not create the admin: the database query failed',
    );
    expect(message).not.toContain('secret-hash');
  });

  // The production driver: a real drizzle node-postgres instance over a client
  // that rejects the user insert with a pg error carrying the row in detail.
  it('prints only the pg message when node-postgres rejects a query', async () => {
    const client = {
      query: async (
        q: string | { text: string; rowMode?: string },
        params: unknown[],
      ) => {
        const text = typeof q === 'string' ? q : q.text;
        const arrayRows = typeof q !== 'string' && q.rowMode === 'array';
        if (/^(begin|rollback|commit)/i.test(text)) return { rows: [] };
        if (/from "roles"/i.test(text)) {
          return { rows: arrayRows ? [['r1']] : [{ id: 'r1' }] };
        }
        if (/from "users"/i.test(text)) return { rows: [] };
        const error = new pg.DatabaseError(
          'new row for relation "users" violates check constraint "x"',
          0,
          'error',
        );
        error.detail = `Failing row contains (${JSON.stringify(params)})`;
        throw error;
      },
    };
    const err: string[] = [];

    const code = await runAdminCreate(
      { ADMIN_EMAIL: 'ana@example.com' },
      () => ({
        db: nodePgDrizzle({ client: client as never, relations }) as never,
        close: async () => {},
      }),
      new PasswordHasher({ logN: 10 }),
      { log: () => {}, error: (message: string) => err.push(message) },
    );

    expect(code).toBe(1);
    expect(err).toEqual([
      'Could not create the admin: new row for relation "users" violates check constraint "x"',
    ]);
  });

  it('shows the message of any other error', () => {
    expect(errorMessage(new Error('connect ECONNREFUSED 127.0.0.1:5432'))).toBe(
      'Could not create the admin: connect ECONNREFUSED 127.0.0.1:5432',
    );
  });
});
