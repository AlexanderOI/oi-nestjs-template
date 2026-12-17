import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { relations } from '#/database';
import { ALL_COMPANY_PERMISSIONS } from '#/modules/authorization/permissions';
import { RoleRepository } from '#/modules/role/role.repository';
import {
  companies,
  memberships,
  membershipRoles,
  rolePermissions,
  roles,
  users,
} from '#/schema';

// The company half of the request path (companies S3): one query, run by
// JwtAuth only for a still-valid token that sends X-Company-Id.
describe('RoleRepository.companyAccess', () => {
  let client: PGlite;
  let db: ReturnType<typeof drizzle<typeof relations>>;
  let repository: RoleRepository;
  let userId: string;
  let companyId: string;

  beforeEach(async () => {
    client = new PGlite();
    db = drizzle({ client, relations });
    await migrate(db, { migrationsFolder: './drizzle' });
    repository = new RoleRepository(db as never);
    [{ id: userId }] = await db
      .insert(users)
      .values({
        email: 'ana@example.com',
        name: 'A',
        username: 'ana',
        password: 'x',
      })
      .returning({ id: users.id });
    [{ id: companyId }] = await db
      .insert(companies)
      .values({ name: 'Acme', slug: 'acme' })
      .returning({ id: companies.id });
  });

  afterEach(async () => {
    await client.close();
  });

  const role = async (
    name: string,
    permissions: string[],
    isSystem = false,
  ) => {
    const [row] = await db
      .insert(roles)
      .values({ companyId, name, isSystem })
      .returning({ id: roles.id, name: roles.name });
    if (permissions.length > 0) {
      await db
        .insert(rolePermissions)
        .values(
          permissions.map((permission) => ({ roleId: row.id, permission })),
        );
    }
    return row;
  };

  const member = async (
    roleIds: string[],
    status: 'active' | 'disabled' = 'active',
  ) => {
    await db.insert(memberships).values({ companyId, userId, status });
    if (roleIds.length > 0) {
      await db
        .insert(membershipRoles)
        .values(roleIds.map((roleId) => ({ companyId, userId, roleId })));
    }
  };

  it('returns null for an unknown company', async () => {
    await expect(
      repository.companyAccess(userId, '00000000-0000-4000-8000-000000000000'),
    ).resolves.toBeNull();
  });

  it('returns the company state and no membership for a non-member', async () => {
    await expect(repository.companyAccess(userId, companyId)).resolves.toEqual({
      companyActive: true,
      membershipStatus: null,
      roles: [],
      permissions: [],
    });
  });

  it("returns the member's roles by name and their catalog company permissions once, in catalog order", async () => {
    const support = await role('support', ['roles.view', 'users.view']);
    const auditor = await role('auditor', [
      'users.view',
      'users.fly',
      'companies.view',
    ]);
    await member([support.id, auditor.id]);

    await expect(repository.companyAccess(userId, companyId)).resolves.toEqual({
      companyActive: true,
      membershipStatus: 'active',
      roles: [auditor, support],
      permissions: ['users.view', 'roles.view'],
    });
  });

  it('gives a system role every company permission without storing them', async () => {
    const admin = await role('Admin', [], true);
    await member([admin.id]);

    const access = await repository.companyAccess(userId, companyId);

    expect(access?.permissions).toEqual(ALL_COMPANY_PERMISSIONS);
  });

  it('lists the member companies with their logo key in the same query', async () => {
    const admin = await role('Admin', [], true);
    await member([admin.id]);
    await db.update(companies).set({ logo: 'logos/acme.png' });

    await expect(repository.memberCompanies(userId)).resolves.toEqual([
      {
        id: companyId,
        name: 'Acme',
        slug: 'acme',
        logo: 'logos/acme.png',
        roles: ['Admin'],
        isAdmin: true,
      },
    ]);
  });

  it('reports a disabled membership and an inactive company', async () => {
    await member([], 'disabled');
    await db.update(companies).set({ active: false });

    await expect(repository.companyAccess(userId, companyId)).resolves.toEqual({
      companyActive: false,
      membershipStatus: 'disabled',
      roles: [],
      permissions: [],
    });
  });
});
