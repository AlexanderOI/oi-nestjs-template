import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { type Database, relations } from '#/database';
import { CompanyRepository } from '#/modules/company/company.repository';
import { InvitationRepository } from '#/modules/invitation/invitation.repository';
import { MemberRepository } from '#/modules/member/member.repository';
import type { SortDirection } from '#/platform/pagination/pagination';

// Each sortable text field has an index in the list's exact order (key, then
// id), so a page is read from the index instead of sorting the whole table.
// The repositories' own queries are captured and explained on the migrated
// schema, with sequential scans and sorts off so the planner shows the index
// that can give the order, not the plan that is cheapest on empty tables: a
// Sort still appears when no index can.
describe('list sort indexes', () => {
  let client: PGlite;
  let queries: { sql: string; params: unknown[] }[];
  let db: Database;

  const companyId = '00000000-0000-4000-8000-000000000001';

  beforeAll(async () => {
    client = new PGlite();
    const migrator = drizzle({ client, relations });
    await migrate(migrator, { migrationsFolder: './drizzle' });
    await client.exec(
      'set enable_seqscan = off; set enable_sort = off; set enable_incremental_sort = off',
    );
    db = drizzle({
      client,
      relations,
      logger: { logQuery: (sql, params) => queries.push({ sql, params }) },
    }) as unknown as Database;
  });

  afterAll(async () => {
    await client.close();
  });

  beforeEach(() => {
    queries = [];
  });

  const plan = async (run: () => Promise<unknown>) => {
    await run();
    const page = queries.find((query) =>
      / order by .* limit \$\d+/.test(query.sql),
    );
    const result = await client.query<{ 'QUERY PLAN': string }>(
      `explain (costs off) ${page!.sql}`,
      page!.params,
    );

    return result.rows.map((row) => row['QUERY PLAN']).join('\n');
  };

  const window = <F extends string>(field: F, direction: SortDirection) => ({
    limit: 20,
    offset: 0,
    sort: { field, direction },
  });

  const cases = [
    {
      list: 'companies by name',
      index: 'companies_lower_name_id_idx',
      run: (direction: SortDirection) =>
        new CompanyRepository(db).page(window('name', direction)),
    },
    {
      list: 'members by name',
      index: 'users_lower_name_id_idx',
      run: (direction: SortDirection) =>
        new MemberRepository(db).page(companyId, window('name', direction), {}),
    },
    {
      list: 'members by email',
      index: 'users_lower_email_id_idx',
      run: (direction: SortDirection) =>
        new MemberRepository(db).page(
          companyId,
          window('email', direction),
          {},
        ),
    },
    {
      list: 'invitations by email',
      index: 'invitations_company_id_email_id_idx',
      run: (direction: SortDirection) =>
        new InvitationRepository(db).page(
          companyId,
          window('email', direction),
        ),
    },
  ];

  describe.each(cases)('$list', ({ index, run }) => {
    it.each(['asc', 'desc'] as const)(
      `reads the %s order from ${index} without sorting`,
      async (direction) => {
        const explained = await plan(() => run(direction));

        expect(explained).toContain(`using ${index}`);
        expect(explained).not.toMatch(/Sort/);
      },
    );
  });
});
