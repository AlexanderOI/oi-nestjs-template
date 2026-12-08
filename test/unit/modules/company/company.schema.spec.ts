import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { relations } from '#/database';
import { isUniqueViolation } from '#/platform/database/errors';
import {
  companies,
  invitations,
  membershipRoles,
  memberships,
  roles,
  users,
} from '#/schema';

// The multi-company tables (companies S1) against the real migrations: the
// database itself keeps a role inside its company.
describe('company schema', () => {
  let client: PGlite;
  let db: ReturnType<typeof drizzle<typeof relations>>;
  let seq = 0;

  beforeEach(async () => {
    client = new PGlite();
    db = drizzle({ client, relations });
    await migrate(db, { migrationsFolder: './drizzle' });
  });

  afterEach(async () => {
    await client.close();
  });

  const newUser = async () => {
    const n = ++seq;
    const [user] = await db
      .insert(users)
      .values({
        email: `u${n}@example.com`,
        name: `U${n}`,
        username: `user_${n}`,
        password: 'x',
      })
      .returning();
    return user;
  };

  const newCompany = async (slug: string) => {
    const [company] = await db
      .insert(companies)
      .values({ name: slug, slug })
      .returning();
    return company;
  };

  const newRole = async (companyId: string, name: string) => {
    const [role] = await db
      .insert(roles)
      .values({ companyId, name })
      .returning();
    return role;
  };

  const join = (companyId: string, userId: string) =>
    db.insert(memberships).values({ companyId, userId, status: 'active' });

  // Drizzle wraps the driver error; the SQLSTATE is on a cause.
  const sqlState = (error: unknown): string | undefined => {
    for (
      let e = error as { code?: string; cause?: unknown } | undefined;
      e;
      e = e.cause as typeof e
    ) {
      if (typeof e.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code)) {
        return e.code;
      }
    }
    return undefined;
  };

  it('creates a user who is not a platform admin by default', async () => {
    const user = await newUser();

    const [row] = await db
      .select({ isPlatformAdmin: users.isPlatformAdmin })
      .from(users)
      .where(eq(users.id, user.id));
    expect(row).toEqual({ isPlatformAdmin: false });
  });

  it('creates an active company with a unique slug', async () => {
    const company = await newCompany('acme');

    expect(company).toMatchObject({ name: 'acme', slug: 'acme', active: true });
    expect(company.createdAt).toBeInstanceOf(Date);
    const error = await newCompany('acme').catch((e: unknown) => e);
    expect(isUniqueViolation(error)).toBe(true);
  });

  it('allows the same role name in two companies but not twice in one', async () => {
    const acme = await newCompany('acme');
    const globex = await newCompany('globex');
    await newRole(acme.id, 'Admin');
    await newRole(globex.id, 'Admin');

    const error = await newRole(acme.id, 'Admin').catch((e: unknown) => e);

    expect(isUniqueViolation(error)).toBe(true);
    expect(await db.select().from(roles)).toHaveLength(2);
  });

  it('requires a company on every role', async () => {
    const error = await db
      .insert(roles)
      .values({ name: 'orphan' } as never)
      .catch((e: unknown) => e);

    expect(sqlState(error)).toBe('23502'); // not_null_violation
  });

  it('accepts a membership role whose role belongs to the membership company', async () => {
    const user = await newUser();
    const acme = await newCompany('acme');
    const role = await newRole(acme.id, 'Admin');
    await join(acme.id, user.id);

    await db
      .insert(membershipRoles)
      .values({ companyId: acme.id, userId: user.id, roleId: role.id });

    expect(await db.select().from(membershipRoles)).toEqual([
      { companyId: acme.id, userId: user.id, roleId: role.id },
    ]);
  });

  it('reads a membership with its company roles through the relations', async () => {
    const user = await newUser();
    const acme = await newCompany('acme');
    const globex = await newCompany('globex');
    const admin = await newRole(acme.id, 'Admin');
    await newRole(globex.id, 'Admin');
    await join(acme.id, user.id);
    await join(globex.id, user.id);
    await db
      .insert(membershipRoles)
      .values({ companyId: acme.id, userId: user.id, roleId: admin.id });

    const found = await db.query.memberships.findMany({
      where: { userId: user.id },
      columns: { companyId: true },
      with: {
        company: { columns: { slug: true } },
        roles: { columns: { id: true, name: true } },
      },
    });
    found.sort((a, b) => a.company.slug.localeCompare(b.company.slug));

    expect(found).toEqual([
      {
        companyId: acme.id,
        company: { slug: 'acme' },
        roles: [{ id: admin.id, name: 'Admin' }],
      },
      { companyId: globex.id, company: { slug: 'globex' }, roles: [] },
    ]);
  });

  it('rejects a membership role whose role belongs to another company', async () => {
    const user = await newUser();
    const acme = await newCompany('acme');
    const globex = await newCompany('globex');
    const globexAdmin = await newRole(globex.id, 'Admin');
    await join(acme.id, user.id);

    const error = await db
      .insert(membershipRoles)
      .values({ companyId: acme.id, userId: user.id, roleId: globexAdmin.id })
      .catch((e: unknown) => e);

    expect(sqlState(error)).toBe('23503'); // foreign_key_violation
    expect(await db.select().from(membershipRoles)).toEqual([]);
  });

  it('rejects a membership role without a membership in that company', async () => {
    const user = await newUser();
    const acme = await newCompany('acme');
    const role = await newRole(acme.id, 'Admin');

    const error = await db
      .insert(membershipRoles)
      .values({ companyId: acme.id, userId: user.id, roleId: role.id })
      .catch((e: unknown) => e);

    expect(sqlState(error)).toBe('23503');
  });

  it('rejects an unknown membership status', async () => {
    const user = await newUser();
    const acme = await newCompany('acme');

    const error = await db
      .insert(memberships)
      .values({
        companyId: acme.id,
        userId: user.id,
        status: 'banned' as never,
      })
      .catch((e: unknown) => e);

    expect(sqlState(error)).toBe('23514'); // check_violation
  });

  it('removes the role assignments when the membership, role or company goes', async () => {
    const ana = await newUser();
    const eva = await newUser();
    const acme = await newCompany('acme');
    const admin = await newRole(acme.id, 'Admin');
    const viewer = await newRole(acme.id, 'Viewer');
    await join(acme.id, ana.id);
    await join(acme.id, eva.id);
    await db.insert(membershipRoles).values([
      { companyId: acme.id, userId: ana.id, roleId: admin.id },
      { companyId: acme.id, userId: ana.id, roleId: viewer.id },
      { companyId: acme.id, userId: eva.id, roleId: viewer.id },
    ]);

    await db.delete(roles).where(eq(roles.id, viewer.id));
    expect(await db.select().from(membershipRoles)).toEqual([
      { companyId: acme.id, userId: ana.id, roleId: admin.id },
    ]);

    await db.delete(memberships).where(eq(memberships.userId, ana.id));
    expect(await db.select().from(membershipRoles)).toEqual([]);

    await db.delete(companies).where(eq(companies.id, acme.id));
    expect(await db.select().from(memberships)).toEqual([]);
    expect(await db.select().from(roles)).toEqual([]);
  });

  it('removes a deleted user from every company', async () => {
    const user = await newUser();
    const acme = await newCompany('acme');
    await join(acme.id, user.id);

    await db.delete(users).where(eq(users.id, user.id));

    expect(await db.select().from(memberships)).toEqual([]);
  });

  it('stores invitations by a unique token hash', async () => {
    const inviter = await newUser();
    const acme = await newCompany('acme');
    const invitation = {
      companyId: acme.id,
      email: 'new@example.com',
      invitedBy: inviter.id,
      expiresAt: new Date(Date.now() + 72 * 3600_000),
    };

    const [created] = await db
      .insert(invitations)
      .values({ ...invitation, tokenHash: 'hash-1' })
      .returning();
    expect(created).toMatchObject({ ...invitation, acceptedAt: null });

    const error = await db
      .insert(invitations)
      .values({ ...invitation, tokenHash: 'hash-1' })
      .catch((e: unknown) => e);
    expect(isUniqueViolation(error)).toBe(true);
  });
});
