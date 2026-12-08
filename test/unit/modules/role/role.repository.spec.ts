import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { relations } from '#/database';
import { ALL_PERMISSIONS } from '#/modules/authorization/permissions';
import { RoleRepository } from '#/modules/role/role.repository';
import { users } from '#/schema';

// Company roles are loaded per active company in companies T2; until then only
// the platform admin (companies S2) has permissions.
describe('RoleRepository.accessOf', () => {
  let client: PGlite;
  let db: ReturnType<typeof drizzle<typeof relations>>;
  let repository: RoleRepository;

  beforeEach(async () => {
    client = new PGlite();
    db = drizzle({ client, relations });
    await migrate(db, { migrationsFolder: './drizzle' });
    repository = new RoleRepository(db as never);
  });

  afterEach(async () => {
    await client.close();
  });

  const newUser = async (isPlatformAdmin: boolean) => {
    const [user] = await db
      .insert(users)
      .values({
        email: `${isPlatformAdmin ? 'root' : 'ana'}@example.com`,
        name: 'U',
        username: isPlatformAdmin ? 'root' : 'ana',
        password: 'x',
        isPlatformAdmin,
      })
      .returning({ id: users.id });
    return user.id;
  };

  it('gives a platform admin every permission', async () => {
    const id = await newUser(true);

    await expect(repository.accessOf(id)).resolves.toEqual({
      roles: [],
      permissions: ALL_PERMISSIONS,
    });
  });

  it('gives any other user no permissions', async () => {
    const id = await newUser(false);

    await expect(repository.accessOf(id)).resolves.toEqual({
      roles: [],
      permissions: [],
    });
  });

  it('gives an unknown user no permissions', async () => {
    await expect(
      repository.accessOf('00000000-0000-4000-8000-000000000000'),
    ).resolves.toEqual({ roles: [], permissions: [] });
  });
});
