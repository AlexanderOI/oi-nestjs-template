import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

// review-findings T7b V-rollout: the database itself keeps every slug a
// company has had, so a writer that bypasses CompanyRepository (a script,
// manual SQL, a previous app version) can neither drop an old slug nor take
// another company's.
describe(
  'migrations: company slug reservation trigger',
  { timeout: 30_000 },
  () => {
    let client: PGlite;

    beforeEach(async () => {
      client = new PGlite();
      await migrate(drizzle({ client }), { migrationsFolder: './drizzle' });
    });

    afterEach(async () => {
      await client.close();
    });

    const rows = async <T>(query: string) =>
      (await client.query<T>(query)).rows;

    const reservations = () =>
      rows(`
      SELECT s.slug, c.name AS company
      FROM company_slugs s JOIN companies c ON c.id = s.company_id
      ORDER BY s.slug
    `);

    const companiesNow = () =>
      rows('SELECT name, slug FROM companies ORDER BY name');

    it('reserves the slug of a company inserted with plain SQL', async () => {
      await client.exec(
        `INSERT INTO companies (name, slug) VALUES ('Acme', 'acme')`,
      );

      expect(await reservations()).toEqual([{ slug: 'acme', company: 'Acme' }]);
    });

    it('reserves the previous and the new slug of a plain SQL rename', async () => {
      await client.exec(`
      INSERT INTO companies (name, slug) VALUES ('Acme', 'acme');
      UPDATE companies SET slug = 'acme-new' WHERE slug = 'acme';
    `);

      expect(await reservations()).toEqual([
        { slug: 'acme', company: 'Acme' },
        { slug: 'acme-new', company: 'Acme' },
      ]);
    });

    it('reserves a slug unreserved before (a company the history missed) when it is renamed', async () => {
      await client.exec(`
      INSERT INTO companies (name, slug) VALUES ('Acme', 'acme');
      DELETE FROM company_slugs;
      UPDATE companies SET slug = 'acme-new' WHERE slug = 'acme';
    `);

      expect(await reservations()).toEqual([
        { slug: 'acme', company: 'Acme' },
        { slug: 'acme-new', company: 'Acme' },
      ]);
    });

    it("refuses with 23505 an insert taking another company's earlier slug, storing nothing", async () => {
      await client.exec(`
      INSERT INTO companies (name, slug) VALUES ('Globex', 'globex');
      UPDATE companies SET slug = 'globex-new' WHERE slug = 'globex';
    `);

      await expect(
        client.query(
          `INSERT INTO companies (name, slug) VALUES ('Taker', 'globex')`,
        ),
      ).rejects.toMatchObject({ code: '23505' });

      expect(await companiesNow()).toEqual([
        { name: 'Globex', slug: 'globex-new' },
      ]);
      expect(await reservations()).toEqual([
        { slug: 'globex', company: 'Globex' },
        { slug: 'globex-new', company: 'Globex' },
      ]);
    });

    it("refuses with 23505 a rename to another company's earlier slug, changing nothing", async () => {
      await client.exec(`
      INSERT INTO companies (name, slug) VALUES ('Globex', 'globex'), ('Acme', 'acme');
      UPDATE companies SET slug = 'globex-new' WHERE slug = 'globex';
    `);

      await expect(
        client.query(
          `UPDATE companies SET name = 'Changed', slug = 'globex' WHERE slug = 'acme'`,
        ),
      ).rejects.toMatchObject({ code: '23505' });

      expect(await companiesNow()).toEqual([
        { name: 'Acme', slug: 'acme' },
        { name: 'Globex', slug: 'globex-new' },
      ]);
      expect(await reservations()).toEqual([
        { slug: 'acme', company: 'Acme' },
        { slug: 'globex', company: 'Globex' },
        { slug: 'globex-new', company: 'Globex' },
      ]);
    });

    it('lets a company go back to its own earlier slug without new rows', async () => {
      await client.exec(`
      INSERT INTO companies (name, slug) VALUES ('Acme', 'acme');
      UPDATE companies SET slug = 'acme-new' WHERE slug = 'acme';
      UPDATE companies SET slug = 'acme' WHERE slug = 'acme-new';
    `);

      expect(await companiesNow()).toEqual([{ name: 'Acme', slug: 'acme' }]);
      expect(await reservations()).toEqual([
        { slug: 'acme', company: 'Acme' },
        { slug: 'acme-new', company: 'Acme' },
      ]);
    });

    it('leaves the reservations alone when an update does not touch the slug', async () => {
      await client.exec(`
      INSERT INTO companies (name, slug) VALUES ('Acme', 'acme');
      UPDATE companies SET name = 'Acme Renamed', slug = slug;
      UPDATE companies SET name = 'Acme Again';
    `);

      expect(await reservations()).toEqual([
        { slug: 'acme', company: 'Acme Again' },
      ]);
    });
  },
);
