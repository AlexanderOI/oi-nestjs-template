import type { ConfigService } from '@nestjs/config';
import type { Database, Transaction } from '#/database';
import type { CompanyRepository } from '#/modules/company/company.repository';
import { CompanyService } from '#/modules/company/company.service';
import type { InvitationService } from '#/modules/invitation/invitation.service';
import type { RoleRepository } from '#/modules/role/role.repository';
import type { UserRepository } from '#/modules/user/user.repository';
import type { EnvironmentVariables } from '#/platform/config/env.validation';

// The slug race: e2e tests run on PGlite, one connection, so two inserts never
// really collide there. Here insertIfSlugFree() answers null as it does when a
// concurrent transaction committed the slug first.
describe('CompanyService.createPersonal', () => {
  const tx = {} as Transaction;
  const company = {
    id: 'c1',
    name: 'ana',
    slug: 'ana-2',
    active: true,
    createdAt: new Date(),
  };

  const setup = (inserts: (typeof company | null)[]) => {
    const companies = {
      slugsLike: vi
        .fn()
        .mockResolvedValueOnce(new Set<string>())
        .mockResolvedValue(new Set(['ana'])),
      insertIfSlugFree: vi.fn(),
      addMembership: vi.fn().mockResolvedValue(undefined),
    };
    for (const result of inserts) {
      companies.insertIfSlugFree.mockResolvedValueOnce(result);
    }
    const roles = {
      createSystemAdmin: vi.fn().mockResolvedValue('r1'),
      grant: vi.fn().mockResolvedValue(undefined),
    };
    const service = new CompanyService(
      {} as Database,
      companies as unknown as CompanyRepository,
      roles as unknown as RoleRepository,
      {} as UserRepository,
      {} as InvitationService,
      {} as ConfigService<EnvironmentVariables, true>,
    );
    return { service, companies, roles };
  };

  it('retries with the next free slug when a concurrent insert takes it', async () => {
    const { service, companies, roles } = setup([null, company]);

    await expect(
      service.createPersonal({ id: 'u1', username: 'ana' }, tx),
    ).resolves.toBe(company);

    expect(
      companies.insertIfSlugFree.mock.calls.map(([data]) => data.slug),
    ).toEqual(['ana', 'ana-2']);
    expect(roles.grant).toHaveBeenCalledWith('c1', 'u1', ['r1'], tx);
  });

  it('gives up after 5 attempts, creating no role or membership', async () => {
    const { service, companies, roles } = setup([null, null, null, null, null]);

    await expect(
      service.createPersonal({ id: 'u1', username: 'ana' }, tx),
    ).rejects.toThrow('Could not find a free slug for "ana"');

    expect(companies.insertIfSlugFree).toHaveBeenCalledTimes(5);
    expect(roles.createSystemAdmin).not.toHaveBeenCalled();
    expect(companies.addMembership).not.toHaveBeenCalled();
  });
});
