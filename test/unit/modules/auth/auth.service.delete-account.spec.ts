import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { relations, type Transaction } from '#/database';
import { AuthService } from '#/modules/auth/auth.service';
import { MembershipsChangedError } from '#/modules/company/company.errors';
import { CompanyRepository } from '#/modules/company/company.repository';
import { CompanyService } from '#/modules/company/company.service';
import { RoleRepository } from '#/modules/role/role.repository';
import { UserRepository } from '#/modules/user/user.repository';
import { companies, membershipRoles, memberships, roles, users } from '#/schema';

const C1 = '10000000-0000-4000-8000-000000000001';
const C2 = '20000000-0000-4000-8000-000000000002';
const C3 = '30000000-0000-4000-8000-000000000003';
const NAMES: Record<string, string> = { [C1]: 'c1', [C2]: 'c2', [C3]: 'c3' };

// Deleting an account locks every company it is in, in id order, before its
// user row, the direction inviting takes (the company, then a membership whose
// foreign key share-locks the user row), so the two cannot deadlock on
// Postgres. PGlite has one connection, so the order is read from the statements
// AuthService.deleteAccount() runs.
describe('AuthService.deleteAccount lock order', { timeout: 30_000 }, () => {
  let client: PGlite;
  let db: ReturnType<typeof drizzle<typeof relations>>;
  let userRepository: UserRepository;
  let service: AuthService;
  let queries: { query: string; params: unknown[] }[];
  let userId: string;
  let otherId: string;

  beforeEach(async () => {
    client = new PGlite();
    queries = [];
    db = drizzle({
      client,
      relations,
      logger: { logQuery: (query, params) => queries.push({ query, params }) },
    });
    await migrate(db, { migrationsFolder: './drizzle' });

    userRepository = new UserRepository(db as never);
    const roleRepository = new RoleRepository(db as never);
    const companyService = new CompanyService(
      db as never,
      new CompanyRepository(db as never),
      roleRepository,
      userRepository,
      {} as never,
      {} as never,
      { url: (key: string) => key } as never,
      { record: vi.fn() } as never,
    );
    service = new AuthService(
      db as never,
      userRepository,
      companyService,
      { dropPendingTo: vi.fn() } as never,
      { verify: vi.fn().mockResolvedValue(true) } as never,
      { revokeAll: vi.fn() } as never,
      {} as never,
      {} as never,
      { get: () => 'http://app.test' } as never,
      { deleteAllUserEmailTokens: vi.fn() } as never,
      {} as never,
      { url: (key: string) => key, delete: vi.fn() } as never,
      { register: vi.fn() } as never,
      { record: vi.fn(), forgetEmails: vi.fn() } as never,
    );

    [{ id: userId }, { id: otherId }] = await db
      .insert(users)
      .values([
        { email: 'gone@example.com', name: 'gone', username: 'gone', password: 'x' },
        { email: 'other@example.com', name: 'other', username: 'other', password: 'x' },
      ])
      .returning({ id: users.id });

    // c2 is listed first on purpose: locks follow company ids, not insertion.
    // c2: both are Admins (the account can go). c1: only the account (it is
    // deactivated).
    await db.insert(companies).values([
      { id: C2, name: 'c2', slug: 'c2' },
      { id: C1, name: 'c1', slug: 'c1' },
    ]);
    const [{ id: admin1 }, { id: admin2 }] = await db
      .insert(roles)
      .values([
        { companyId: C1, name: 'Admin', isSystem: true },
        { companyId: C2, name: 'Admin', isSystem: true },
      ])
      .returning({ id: roles.id });
    await db.insert(memberships).values([
      { companyId: C2, userId, status: 'active' },
      { companyId: C1, userId, status: 'active' },
      { companyId: C2, userId: otherId, status: 'active' },
    ]);
    await db.insert(membershipRoles).values([
      { companyId: C1, userId, roleId: admin1 },
      { companyId: C2, userId, roleId: admin2 },
      { companyId: C2, userId: otherId, roleId: admin2 },
    ]);
  });

  afterEach(async () => {
    await client.close();
  });

  const authUser = () =>
    ({ id: userId, email: 'gone@example.com', isPlatformAdmin: false }) as never;

  // Every row lock taken, in order, named after the company it is about.
  const locks = () =>
    queries.flatMap(({ query, params }) => {
      const company = NAMES[String(params[0])];

      if (/from "companies" .* for no key update$/.test(query)) return [`company ${company}`];
      if (/from "users" .* for update$/.test(query)) return ['user'];
      if (/from "memberships" .* for update$/.test(query)) return [`membership ${company}`];
      if (/from "roles" .* for share$/.test(query)) return [`roles ${company}`];
      return [];
    });

  it('locks the companies in id order, then the user row, then each membership and its roles', async () => {
    queries.length = 0;

    await service.deleteAccount(authUser(), 'secret');

    expect(locks()).toEqual([
      'company c1',
      'company c2',
      'user',
      'membership c1',
      'roles c1',
      'membership c2',
      'roles c2',
      'user',
    ]);
    expect(await db.select().from(memberships).where(eq(memberships.userId, userId))).toEqual([]);
    expect((await db.select().from(companies).where(eq(companies.id, C1)))[0].active).toBe(false);
    expect((await db.select().from(companies).where(eq(companies.id, C2)))[0].active).toBe(true);
  });

  it('reads the memberships again after the user lock: one turned active in between is checked', async () => {
    await db.update(memberships).set({ status: 'invited' }).where(eq(memberships.companyId, C2));
    const lock = userRepository.lockForUpdate.bind(userRepository);
    vi.spyOn(userRepository, 'lockForUpdate').mockImplementation(async (id, tx) => {
      await tx.update(memberships).set({ status: 'active' }).where(eq(memberships.companyId, C2));
      await lock(id, tx);
    });
    queries.length = 0;

    await service.deleteAccount(authUser(), 'secret');

    expect(locks()).toContain('membership c2');
  });

  it('starts again when a membership appears in a company it had not locked', async () => {
    const lock = userRepository.lockForUpdate.bind(userRepository);
    let calls = 0;
    vi.spyOn(userRepository, 'lockForUpdate').mockImplementation(async (id, tx) => {
      if (++calls === 1) await joinC3(tx);
      await lock(id, tx);
    });
    queries.length = 0;

    await service.deleteAccount(authUser(), 'secret');

    expect(calls).toBe(2);
    // The first attempt stops right after the user lock; the second takes
    // every lock again from the start.
    expect(locks().slice(0, 5)).toEqual(['company c1', 'company c2', 'user', 'company c1', 'company c2']);
    expect(await db.select().from(memberships).where(eq(memberships.userId, userId))).toEqual([]);
  });

  it('gives up after three attempts, changing nothing', async () => {
    const lock = userRepository.lockForUpdate.bind(userRepository);
    const spy = vi.spyOn(userRepository, 'lockForUpdate').mockImplementation(async (id, tx) => {
      await joinC3(tx);
      await lock(id, tx);
    });
    const before = await db.select().from(memberships);

    await expect(service.deleteAccount(authUser(), 'secret')).rejects.toBeInstanceOf(
      MembershipsChangedError,
    );

    expect(spy).toHaveBeenCalledTimes(3);
    expect(await db.select().from(memberships)).toEqual(before);
    expect((await db.select().from(users).where(eq(users.id, userId)))[0].deletedAt).toBeNull();
  });

  const joinC3 = async (tx: Transaction) => {
    await tx.insert(companies).values({ id: C3, name: 'c3', slug: 'c3' });
    await tx.insert(memberships).values({ companyId: C3, userId, status: 'active' });
  };
});

describe('UserRepository with a deleted account', { timeout: 30_000 }, () => {
  let client: PGlite;
  let db: ReturnType<typeof drizzle<typeof relations>>;
  let repository: UserRepository;

  beforeEach(async () => {
    client = new PGlite();
    db = drizzle({ client, relations });
    await migrate(db, { migrationsFolder: './drizzle' });
    repository = new UserRepository(db as never);
  });

  afterEach(async () => {
    await client.close();
  });

  it('finds no password, credentials or token owner for it', async () => {
    const [{ id }] = await db
      .insert(users)
      .values({ email: 'gone@example.com', name: 'gone', username: 'gone', password: 'hash' })
      .returning({ id: users.id });
    expect(await repository.findPassword(id)).toBe('hash');

    await db.transaction((tx) => repository.softDelete(id, tx as never));

    expect(await repository.findPassword(id)).toBeNull();
    expect(await repository.findCredentials(`deleted+${id}@invalid`)).toBeNull();
    expect(await repository.findTokenOwner(id)).toBeNull();
  });
});
