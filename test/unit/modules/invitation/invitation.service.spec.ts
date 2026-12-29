import type { PasswordHasher, TokenService } from '@nestjs/authentication';
import type { ConfigService } from '@nestjs/config';
import type { Database } from '#/database';
import type { AuditService } from '#/modules/audit/audit.service';
import type { AuthUser } from '#/modules/authorization/auth-user';
import type { CompanyRepository } from '#/modules/company/company.repository';
import type { InvitationRepository } from '#/modules/invitation/invitation.repository';
import { InvitationService } from '#/modules/invitation/invitation.service';
import type { RoleRepository } from '#/modules/role/role.repository';
import type { UserRepository } from '#/modules/user/user.repository';
import type { EnvironmentVariables } from '#/platform/config/env.validation';
import type { MailQueue } from '#/platform/mail/mail.queue';
import type { MailTemplates } from '#/platform/mail/mail.templates';

// The membership is bound to the company only when accepting its invitation
// creates the account.
describe('InvitationService.accept: bound membership', () => {
  const tx = { tx: true };
  const invitation = {
    companyId: 'c1',
    email: 'ana@example.com',
    roleIds: ['r1'],
    invitedBy: 'admin1',
  };

  const setup = (existingUserId: string | null) => {
    const companies = {
      activateMembership: vi.fn().mockResolvedValue(true),
    };
    const users = {
      findIdByEmail: vi.fn().mockResolvedValue(existingUserId),
      usernamesStartingWith: vi.fn().mockResolvedValue(new Set<string>()),
      createIfAbsent: vi.fn().mockResolvedValue({
        user: { id: 'new1' },
        tokenVersion: 0,
      }),
      findTokenOwner: vi.fn().mockResolvedValue({ tokenVersion: 3 }),
    };
    const roles = {
      grant: vi.fn().mockResolvedValue(undefined),
      names: vi.fn().mockResolvedValue([]),
    };
    const invitations = {
      findPending: vi.fn().mockResolvedValue(invitation),
      claim: vi.fn().mockResolvedValue(true),
    };
    const db = {
      transaction: vi.fn((run: (t: typeof tx) => unknown) => run(tx)),
    };
    const service = new InvitationService(
      db as unknown as Database,
      invitations as unknown as InvitationRepository,
      companies as unknown as CompanyRepository,
      roles as unknown as RoleRepository,
      users as unknown as UserRepository,
      { hash: vi.fn().mockResolvedValue('hash') } as unknown as PasswordHasher,
      {
        issue: vi.fn().mockResolvedValue({ accessToken: 'a', expiresIn: 900 }),
      } as unknown as TokenService,
      {} as MailQueue,
      { register: vi.fn() } as unknown as MailTemplates,
      {
        get: vi.fn().mockReturnValue('http://app.test'),
      } as unknown as ConfigService<EnvironmentVariables, true>,
      { record: vi.fn() } as unknown as AuditService,
    );
    return { service, companies, roles };
  };

  it('binds the membership of an account the invitation creates', async () => {
    const { service, companies, roles } = setup(null);

    await service.accept({ token: 't', password: 'secret-123' }, null);

    expect(companies.activateMembership).toHaveBeenCalledWith(
      'c1',
      'new1',
      { invitedBy: 'admin1', bound: true },
      tx,
    );
    expect(roles.grant).toHaveBeenCalledWith('c1', 'new1', ['r1'], tx);
  });

  it('does not bind the membership of an existing account', async () => {
    const { service, companies } = setup('u1');

    await service.accept({ token: 't' }, { id: 'u1' } as AuthUser);

    expect(companies.activateMembership).toHaveBeenCalledWith(
      'c1',
      'u1',
      { invitedBy: 'admin1', bound: false },
      tx,
    );
  });
});
