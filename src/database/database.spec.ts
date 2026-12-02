import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { isUniqueViolation } from '#/database/database';
import { relations } from '#/database/relations';
import { users } from '#/database/schema';

// PostgreSQL en memoria (PGlite): comprueba que las migraciones de ./drizzle
// se aplican y coinciden con el esquema, sin necesitar Docker.
describe('database schema', () => {
  let client: PGlite;
  let db: ReturnType<typeof drizzle<typeof relations>>;

  beforeAll(async () => {
    client = new PGlite();
    db = drizzle({ client, relations });
    await migrate(db, { migrationsFolder: './drizzle' });
  });

  afterAll(async () => {
    await client.close();
  });

  it('inserts and reads a user', async () => {
    const [created] = await db
      .insert(users)
      .values({ email: 'ana@example.com', name: 'Ana' })
      .returning();

    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(created.createdAt).toBeInstanceOf(Date);
    await expect(
      db.query.users.findFirst({ where: { email: 'ana@example.com' } }),
    ).resolves.toMatchObject({ name: 'Ana' });
  });

  it('detects a duplicate email as a unique violation', async () => {
    await db.insert(users).values({ email: 'dup@example.com', name: 'A' });

    const error = await db
      .insert(users)
      .values({ email: 'dup@example.com', name: 'B' })
      .catch((e: unknown) => e);

    expect(isUniqueViolation(error)).toBe(true);
  });
});
