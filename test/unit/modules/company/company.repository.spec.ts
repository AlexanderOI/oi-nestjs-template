import { PGlite } from '@electric-sql/pglite';
import { asc, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { relations } from '#/database';
import { SlugTakenError } from '#/modules/company/company.errors';
import { CompanyRepository } from '#/modules/company/company.repository';
import { companies, companySlugs } from '#/schema';

// frontend-readiness T7b: create and rename take their locks in the same
// order, companies first and company_slugs after, so a create and a rename to
// the same slug cannot deadlock on Postgres. PGlite has one connection, so the
// order is read from the statements the repository runs.
describe('CompanyRepository slug lock order', { timeout: 30_000 }, () => {
  let client: PGlite;
  let db: ReturnType<typeof drizzle<typeof relations>>;
  let repository: CompanyRepository;
  let queries: string[];

  beforeEach(async () => {
    client = new PGlite();
    queries = [];
    db = drizzle({
      client,
      relations,
      logger: { logQuery: (query) => queries.push(query) },
    });
    await migrate(db, { migrationsFolder: './drizzle' });
    repository = new CompanyRepository(db as never);
  });

  afterEach(async () => {
    await client.close();
  });

  const writes = () =>
    queries
      .map((query) => /^(insert into|update) "(companies|company_slugs)"/.exec(query))
      .filter((match) => match !== null)
      .map((match) => `${match[1]} ${match[2]}`);

  const create = (slug: string) =>
    db.transaction((tx) =>
      repository.insertIfSlugFree({ name: slug, slug, createdBy: null as never }, tx as never),
    );

  const slugsOf = async (companyId: string) =>
    (
      await db
        .select({ slug: companySlugs.slug })
        .from(companySlugs)
        .where(eq(companySlugs.companyId, companyId))
        .orderBy(asc(companySlugs.slug))
    ).map((row) => row.slug);

  it('creates: inserts into companies, then reserves in company_slugs', async () => {
    queries.length = 0;

    await create('acme');

    expect(writes()).toEqual(['insert into companies', 'insert into company_slugs']);
  });

  it('renames: updates companies, then reserves in company_slugs', async () => {
    const company = await create('acme');
    queries.length = 0;

    const renamed = await repository.update(company!.id, { slug: 'acme-new' });

    expect(renamed?.slug).toBe('acme-new');
    expect(writes()).toEqual([
      'update companies',
      'insert into company_slugs',
      'insert into company_slugs',
    ]);
    expect(await slugsOf(company!.id)).toEqual(['acme', 'acme-new']);
  });

  it("rolls the rename back when the slug is another company's earlier one", async () => {
    const owner = await create('globex');
    await repository.update(owner!.id, { slug: 'globex-new' });
    const company = await create('acme');

    await expect(
      repository.update(company!.id, { name: 'Changed', slug: 'globex' }),
    ).rejects.toBeInstanceOf(SlugTakenError);

    expect(
      await db
        .select({ name: companies.name, slug: companies.slug })
        .from(companies)
        .where(eq(companies.id, company!.id)),
    ).toEqual([{ name: 'acme', slug: 'acme' }]);
    expect(await slugsOf(company!.id)).toEqual(['acme']);
    expect(await slugsOf(owner!.id)).toEqual(['globex', 'globex-new']);
  });
});
