import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { createHash, randomBytes } from 'node:crypto';
import type { Database, Transaction } from '#/database';
import { AuditAction } from '#/modules/audit/audit-actions';
import { AuditService } from '#/modules/audit/audit.service';
import { linkMailJobId } from '#/modules/auth/mails/mail-job-id';
import type { AuthUser } from '#/modules/authorization/auth-user';
import { CompanyRepository } from '#/modules/company/company.repository';
import type { AcceptInvitationDto } from '#/modules/invitation/dto/accept-invitation.dto';
import {
  InvitationRepository,
  type PendingInvitation,
} from '#/modules/invitation/invitation.repository';
import { InvitationMail } from '#/modules/invitation/mails/invitation.mail';
import type { InvitationSort } from '#/modules/invitation/utils/invitation-sorts';
import { invitationSnapshot } from '#/modules/invitation/utils/snapshot';
import {
  assertMayAssign,
  type Grantor,
  invalidRoles,
} from '#/modules/role/utils/escalation';
import { RoleRepository } from '#/modules/role/role.repository';
import { UserRepository } from '#/modules/user/user.repository';
import {
  nextFreeUsername,
  usernameFromEmail,
} from '#/modules/user/utils/username';
import type { EnvironmentVariables } from '#/platform/config/env.validation';
import { MailQueue } from '#/platform/mail/mail.queue';
import { MailTemplates } from '#/platform/mail/mail.templates';
import type { PageWindow } from '#/platform/pagination/pagination';

export const INVITATION_TEMPLATE = 'invitation';
const TTL_MS = 72 * 60 * 60_000;
const USERNAME_ATTEMPTS = 5;

const invalidInvitation = () =>
  new BadRequestException({
    statusCode: 400,
    error: 'Bad Request',
    message: 'Invalid or expired invitation',
    code: 'invalid_invitation',
  });

const invitationNotFound = () => new NotFoundException('Invitation not found');

const signInRequired = () =>
  new UnauthorizedException({
    statusCode: 401,
    error: 'Unauthorized',
    message: 'Sign in as the invited email to accept this invitation',
    code: 'sign_in_required',
  });

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

class UsernameCollision extends Error {}

export interface CreatedInvitation {
  id: string;
  token: string;
  email: string;
  companyName: string;
  expiresAt: Date;
}

@Injectable()
export class InvitationService {
  private readonly acceptUrl: string;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly invitationRepository: InvitationRepository,
    private readonly companyRepository: CompanyRepository,
    private readonly roleRepository: RoleRepository,
    private readonly userRepository: UserRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokenService: TokenService,
    private readonly mails: MailQueue,
    templates: MailTemplates,
    configService: ConfigService<EnvironmentVariables, true>,
    private readonly auditService: AuditService,
  ) {
    templates.register(INVITATION_TEMPLATE, InvitationMail);

    const appUrl = configService.get('APP_URL', { infer: true }).replace(/\/$/, '');
    this.acceptUrl = `${appUrl}/accept-invitation`;
  }

  // Replaces the pending invitation of the same email, then queues the email
  // (rejects when it cannot be queued). With `grantor`, it must be able to
  // assign the roles given and those the replaced invitation drops.
  async invite(
    companyId: string,
    email: string,
    invitedBy: string | null,
    roleIds: string[] = [],
    grantor?: Grantor,
  ) {
    const company = await this.companyRepository.findById(companyId);
    if (!company) throw new NotFoundException('Company not found');

    const wanted = [...new Set(roleIds.map((id) => id.toLowerCase()))];
    const normalized = email.trim().toLowerCase();

    const { created, granted } = await this.db.transaction(async (tx) => {
      await this.roleRepository.lockCompany(companyId, tx);
      const pending =
        (await this.invitationRepository.pendingRoleIds(companyId, normalized, tx)) ??
        [];

      const found = await this.roleRepository.lockForGrant(
        companyId,
        [...new Set([...wanted, ...pending])],
        tx,
      );

      if (!wanted.every((id) => found.some((role) => role.id === id))) {
        throw invalidRoles();
      }

      if (grantor) assertMayAssign(grantor, found);

      return {
        created: await this.create(
          {
            companyId,
            companyName: company.name,
            email: normalized,
            invitedBy,
            roleIds: wanted,
          },
          tx,
        ),
        granted: found.filter((role) => wanted.includes(role.id)),
      };
    });

    if (invitedBy !== null) {
      this.auditService.record({
        action: AuditAction.INVITE_USER,
        userId: invitedBy,
        companyId,
        entityId: created.id,
        after: invitationSnapshot(created.email, granted),
      });
    }

    await this.send(created);

    return { email: created.email, expiresAt: created.expiresAt };
  }

  // In the caller's transaction: queue its email with `send()` once it commits.
  async create(
    {
      companyId,
      companyName,
      email,
      invitedBy,
      roleIds,
    }: {
      companyId: string;
      companyName: string;
      email: string;
      invitedBy: string | null;
      roleIds: string[];
    },
    tx: Transaction,
  ): Promise<CreatedInvitation> {
    const normalized = email.trim().toLowerCase();
    const userId = await this.userRepository.findIdByEmail(normalized, tx);

    if (userId) {
      const status = await this.companyRepository.membershipStatus(
        companyId,
        userId,
        tx,
      );

      if (status === 'disabled') {
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          message: 'This member is deactivated: reactivate them instead',
          code: 'member_disabled',
        });
      }

      if (status === 'active') {
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          message: 'This email is already a member of the company',
          code: 'already_member',
        });
      }

      await this.companyRepository.addMembership(
        { companyId, userId, status: 'invited', invitedBy },
        tx,
      );
    }

    const token = randomBytes(32).toString('base64url');
    const { id, expiresAt } = await this.invitationRepository.replacePending(
      {
        companyId,
        email: normalized,
        tokenHash: hashToken(token),
        roleIds: [...new Set(roleIds)],
        invitedBy,
        expiresAt: new Date(Date.now() + TTL_MS),
      },
      tx,
    );

    return { id, token, email: normalized, companyName, expiresAt };
  }

  // The same fields whether or not the email has an account; only roles still
  // in the company.
  async page(companyId: string, window: PageWindow<InvitationSort>) {
    const { items, nextCursor, total } = await this.invitationRepository.page(
      companyId,
      window,
    );

    const roles = await this.roleRepository.names(companyId, [
      ...new Set(items.flatMap((item) => item.roleIds)),
    ]);

    return {
      items: items.map((item) => ({
        invitationId: item.id,
        email: item.email,
        roles: roles.filter((role) => item.roleIds.includes(role.id)),
        expiresAt: item.expiresAt,
        invitedBy:
          item.invitedById === null || item.invitedByName === null
            ? null
            : { id: item.invitedById, name: item.invitedByName },
        createdAt: item.createdAt,
      })),
      nextCursor,
      total,
    };
  }

  // Locks company, invitation, then roles, as invite() does. Cancelling drops
  // its roles, so `grantor` must be able to assign them; 404 whatever the
  // reason. Only an `invited` membership of its email is deleted.
  async cancel(
    companyId: string,
    invitationId: string,
    grantor: Grantor & { id: string },
  ) {
    const cancelled = await this.db.transaction(async (tx) => {
      await this.roleRepository.lockCompany(companyId, tx);
      const invitation = await this.invitationRepository.lockPending(
        companyId,
        invitationId,
        tx,
      );

      if (!invitation) throw invitationNotFound();

      const found = await this.roleRepository.lockForGrant(
        companyId,
        invitation.roleIds,
        tx,
      );

      assertMayAssign(grantor, found);

      await this.invitationRepository.delete(companyId, invitationId, tx);
      const userId = await this.userRepository.findIdByEmail(invitation.email, tx);

      if (userId) {
        await this.companyRepository.removeInvitedMembership(companyId, userId, tx);
      }

      return invitationSnapshot(invitation.email, found);
    });

    this.auditService.record({
      action: AuditAction.CANCEL_INVITATION,
      userId: grantor.id,
      companyId,
      entityId: invitationId,
      before: cancelled,
    });
  }

  // A new link for a pending invitation, expired or not; the previous link
  // stops working. `grantor` must be able to assign its roles still in the
  // company. Rejects when the email cannot be queued.
  async resend(
    companyId: string,
    invitationId: string,
    invitedBy: string,
    grantor: Grantor,
  ) {
    const company = await this.companyRepository.findById(companyId);
    if (!company) throw invitationNotFound();

    const { created, found } = await this.db.transaction(async (tx) => {
      await this.roleRepository.lockCompany(companyId, tx);
      const invitation = await this.invitationRepository.lockPending(
        companyId,
        invitationId,
        tx,
        { expired: true },
      );

      if (!invitation) throw invitationNotFound();

      const found = await this.roleRepository.lockForGrant(
        companyId,
        invitation.roleIds,
        tx,
      );

      assertMayAssign(grantor, found);

      return {
        created: await this.create(
          {
            companyId,
            companyName: company.name,
            email: invitation.email,
            invitedBy,
            roleIds: found.map((role) => role.id),
          },
          tx,
        ),
        found,
      };
    });

    this.auditService.record({
      action: AuditAction.RESEND_INVITATION,
      userId: invitedBy,
      companyId,
      entityId: created.id,
      after: invitationSnapshot(created.email, found),
    });

    await this.send(created);

    return { email: created.email, expiresAt: created.expiresAt };
  }

  // After the account's email changed: its invitations stay pending to the
  // address they were sent to.
  dropInvitedMemberships(userId: string, tx: Transaction) {
    return this.companyRepository.removeInvitedMemberships(userId, tx);
  }

  // The account behind the address is being deleted: nobody can accept them.
  dropPendingTo(email: string, tx: Transaction) {
    return this.invitationRepository.deletePendingTo(email, tx);
  }

  // Rejects when the email cannot be queued (Redis down past the timeout).
  async send({ token, email, companyName }: CreatedInvitation) {
    const url = `${this.acceptUrl}?token=${encodeURIComponent(token)}`;

    await this.mails.send(
      InvitationMail,
      { to: email, data: { url, companyName } },
      { jobId: linkMailJobId(INVITATION_TEMPLATE, url) },
    );
  }

  // The token is checked first, so a bad one answers the same 400 whoever
  // asks and whatever else the body says.
  async accept(body: AcceptInvitationDto, authUser: AuthUser | null) {
    const tokenHash = hashToken(body.token);
    const invitation = await this.invitationRepository.findPending(tokenHash);
    if (!invitation) throw invalidInvitation();

    const userId = await this.userRepository.findIdByEmail(invitation.email);

    if (userId) {
      return this.acceptAsMember(invitation, tokenHash, userId, authUser);
    }

    return this.acceptWithNewAccount(invitation, tokenHash, body);
  }

  private async acceptAsMember(
    invitation: PendingInvitation,
    tokenHash: string,
    userId: string,
    authUser: AuthUser | null,
  ) {
    if (!authUser) throw signInRequired();
    if (authUser.id !== userId) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        message: 'This invitation is for another email',
        code: 'invitation_email_mismatch',
      });
    }

    const roles = await this.db.transaction(async (tx) => {
      const claimed = await this.invitationRepository.claim(
        invitation.companyId,
        tokenHash,
        tx,
      );

      if (!claimed) {
        throw invalidInvitation();
      }

      return this.join(invitation, userId, false, tx);
    });

    this.recordAccepted(invitation, userId, roles);

    const owner = await this.userRepository.findTokenOwner(userId);

    return this.issue(invitation.companyId, userId, owner?.tokenVersion ?? 0);
  }

  // A derived username lost to a concurrent sign-up is retried with the next
  // suffix; each attempt is its own transaction.
  private async acceptWithNewAccount(
    invitation: PendingInvitation,
    tokenHash: string,
    { password, username }: AcceptInvitationDto,
  ) {
    if (!password) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'A password is required to create the account',
        code: 'password_required',
      });
    }

    const passwordHash = await this.passwordHasher.hash(password);
    const base = username ?? usernameFromEmail(invitation.email);

    for (let attempt = 0; attempt < USERNAME_ATTEMPTS; attempt++) {
      const candidate = username
        ? username
        : nextFreeUsername(base, await this.userRepository.usernamesStartingWith(base));

      try {
        const created = await this.db.transaction(async (tx) => {
          const claimed = await this.invitationRepository.claim(
            invitation.companyId,
            tokenHash,
            tx,
          );

          if (!claimed) {
            throw invalidInvitation();
          }

          const user = await this.userRepository.createIfAbsent(
            {
              email: invitation.email,
              name: candidate,
              username: candidate,
              password: passwordHash,
              verified: true,
            },
            tx,
          );

          if (!user) {
            if (await this.userRepository.findIdByEmail(invitation.email, tx)) {
              throw signInRequired();
            }
            throw new UsernameCollision();
          }

          const roles = await this.join(invitation, user.user.id, true, tx);

          return { ...user, roles };
        });

        this.recordAccepted(invitation, created.user.id, created.roles);

        return this.issue(
          invitation.companyId,
          created.user.id,
          created.tokenVersion,
        );
      } catch (error) {
        if (!(error instanceof UsernameCollision)) throw error;

        if (username) {
          throw new ConflictException({
            statusCode: 409,
            error: 'Conflict',
            message: 'Username already registered',
            code: 'username_taken',
          });
        }
      }
    }

    throw new Error('Could not find a free username');
  }

  // A membership disabled since the invitation stays disabled. `bound` when
  // the invitation created the account: it then belongs to the company.
  private async join(
    invitation: PendingInvitation,
    userId: string,
    bound: boolean,
    tx: Transaction,
  ) {
    const active = await this.companyRepository.activateMembership(
      invitation.companyId,
      userId,
      { invitedBy: invitation.invitedBy, bound },
      tx,
    );

    if (!active) throw invalidInvitation();

    await this.roleRepository.grant(
      invitation.companyId,
      userId,
      invitation.roleIds,
      tx,
    );

    return this.roleRepository.names(
      invitation.companyId,
      invitation.roleIds,
      tx,
    );
  }

  private recordAccepted(
    { id, companyId, email }: PendingInvitation,
    userId: string,
    roles: { id: string; name: string }[],
  ) {
    this.auditService.record({
      action: AuditAction.ACCEPT_INVITATION,
      userId,
      companyId,
      entityId: id,
      after: invitationSnapshot(email, roles),
    });
  }

  private async issue(companyId: string, userId: string, tokenVersion: number) {
    const tokens = await this.tokenService.issue(userId, {
      method: 'invitation',
      claims: { ver: tokenVersion },
    });

    return { companyId, ...tokens };
  }
}
