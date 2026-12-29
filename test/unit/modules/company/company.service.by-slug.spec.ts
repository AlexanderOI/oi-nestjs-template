import { NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { StorageDisk } from '@nestjs/storage';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type { Database } from '#/database';
import { relations } from '#/database';
import type { AuthUser } from '#/modules/authorization/auth-user';
import { CompanyRepository } from '#/modules/company/company.repository';
import { CompanyService } from '#/modules/company/company.service';
import type { InvitationService } from '#/modules/invitation/invitation.service';
import type { RoleRepository } from '#/modules/role/role.repository';
import type { UserRepository } from '#/modules/user/user.repository';
import type { EnvironmentVariables } from '#/platform/config/env.validation';

// GET /companies/by-slug/:slug runs the same queries whether the slug is
// missing, of a company the caller may not see, or visible, so its timing does
// not tell which slugs exist.
describe('CompanyService.findBySlug', { timeout: 30_000 }, () => {
  let client: PGlite;
  let queries: string[];
  let service: CompanyService;

  const MEMBER = '00000000-0000-4000-8000-000000000001';
  const STRANGER = '00000000-0000-4000-8000-000000000002';
  const ACME = '00000000-0000-4000-8000-0000000000a1';
  const OFF = '00000000-0000-4000-8000-0000000000a2';

  const caller = (id: string, isPlatformAdmin = false) =>
    ({ id, isPlatformAdmin }) as AuthUser;

  beforeEach(async () => {
    client = new PGlite();
    queries = [];
    const db = drizzle({
      client,
      relations,
      logger: { logQuery: (query) => queries.push(query) },
    });
    await migrate(db, { migrationsFolder: './drizzle' });
    await client.exec(`
      INSERT INTO users (id, email, name, username, password) VALUES
        ('${MEMBER}', 'member@test.dev', 'Member', 'member', 'x'),
        ('${STRANGER}', 'stranger@test.dev', 'Stranger', 'stranger', 'x');
      INSERT INTO companies (id, name, slug) VALUES
        ('${ACME}', 'Acme', 'acme-old'),
        ('${OFF}', 'Off', 'off');
      UPDATE companies SET slug = 'acme' WHERE id = '${ACME}';
      UPDATE companies SET active = false WHERE id = '${OFF}';
      INSERT INTO memberships (company_id, user_id, status) VALUES
        ('${ACME}', '${MEMBER}', 'active'),
        ('${OFF}', '${MEMBER}', 'active');
    `);
    service = new CompanyService(
      db as unknown as Database,
      new CompanyRepository(db as unknown as Database),
      {} as RoleRepository,
      {} as UserRepository,
      {} as InvitationService,
      {} as ConfigService<EnvironmentVariables, true>,
      {} as StorageDisk,
      { record: vi.fn() } as never,
    );
    queries.length = 0;
  });

  afterEach(async () => {
    await client.close();
  });

  const countQueries = async (user: AuthUser, slug: string) => {
    queries.length = 0;
    const result = await service
      .findBySlug(user, slug)
      .catch((error: unknown) => error);
    return { result, queries: queries.length };
  };

  it('runs one query for a missing, a hidden and a visible slug alike', async () => {
    const missing = await countQueries(caller(MEMBER), 'no-such-slug');
    const otherCompany = await countQueries(caller(STRANGER), 'acme');
    const earlierOfOther = await countQueries(caller(STRANGER), 'acme-old');
    const deactivated = await countQueries(caller(MEMBER), 'off');
    const visible = await countQueries(caller(MEMBER), 'acme');
    const earlier = await countQueries(caller(MEMBER), 'acme-old');
    const asPlatformAdmin = await countQueries(caller(STRANGER, true), 'off');

    for (const hidden of [missing, otherCompany, earlierOfOther, deactivated]) {
      expect(hidden.result).toBeInstanceOf(NotFoundException);
    }
    expect(visible.result).toEqual({
      id: ACME,
      slug: 'acme',
      name: 'Acme',
      logoUrl: '',
      redirected: false,
    });
    expect(earlier.result).toMatchObject({
      id: ACME,
      slug: 'acme',
      redirected: true,
    });
    expect(asPlatformAdmin.result).toMatchObject({
      id: OFF,
      slug: 'off',
      redirected: false,
    });
    expect(
      [
        missing,
        otherCompany,
        earlierOfOther,
        deactivated,
        visible,
        earlier,
        asPlatformAdmin,
      ].map((run) => run.queries),
    ).toEqual([1, 1, 1, 1, 1, 1, 1]);
  });
});
