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
import { linkMailJobId } from '#/modules/auth/mails/mail-job-id';
import type { AuthUser } from '#/modules/authorization/auth-user';
import { CompanyRepository } from '#/modules/company/company.repository';
import type { AcceptInvitationDto } from '#/modules/invitation/dto/accept-invitation.dto';
import {
  InvitationRepository,
  type PendingInvitation,
} from '#/modules/invitation/invitation.repository';
import { InvitationMail } from '#/modules/invitation/mails/invitation.mail';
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
} from '#/modules/user/username';
import type { EnvironmentVariables } from '#/platform/config/env.validation';
import { MailQueue } from '#/platform/mail/mail.queue';
import { MailTemplates } from '#/platform/mail/mail-templates';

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
    private readonly invitations: InvitationRepository,
    private readonly companies: CompanyRepository,
    private readonly roles: RoleRepository,
    private readonly users: UserRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokens: TokenService,
    private readonly mails: MailQueue,
    templates: MailTemplates,
    config: ConfigService<EnvironmentVariables, true>,
  ) {
    templates.register(INVITATION_TEMPLATE, InvitationMail);
    const appUrl = config.get('APP_URL', { infer: true }).replace(/\/$/, '');
    this.acceptUrl = `${appUrl}/accept-invitation`;
  }

  /**
   * Invites `email` to the company with `roleIds` (granted on acceptance),
   * replacing a pending invitation of the same email, and queues the email.
   * Throws 400 `invalid_roles` for roles outside the company, 404 for an
   * unknown company, 409 `already_member` for an active member or
   * `member_disabled` for a disabled one, and rejects when the email cannot
   * be queued. With `grantor`, it must be able to assign every role given and
   * every role the replaced invitation had and this one drops (403
   * `permission_escalation`).
   */
  async invite(
    companyId: string,
    email: string,
    invitedBy: string | null,
    roleIds: string[] = [],
    grantor?: Grantor,
  ) {
    const company = await this.companies.findById(companyId);
    if (!company) throw new NotFoundException('Company not found');
    const wanted = [...new Set(roleIds.map((id) => id.toLowerCase()))];
    const normalized = email.trim().toLowerCase();
    const created = await this.db.transaction(async (tx) => {
      // Invitations of the company queue here, so the pending roles read
      // below are the ones this invitation replaces.
      await this.roles.lockCompany(companyId, tx);
      const pending =
        (await this.invitations.pendingRoleIds(companyId, normalized, tx)) ??
        [];
      const found = await this.roles.lockForGrant(
        companyId,
        [...new Set([...wanted, ...pending])],
        tx,
      );
      if (!wanted.every((id) => found.some((role) => role.id === id))) {
        throw invalidRoles();
      }
      if (grantor) assertMayAssign(grantor, found);
      return this.create(
        {
          companyId,
          companyName: company.name,
          email: normalized,
          invitedBy,
          roleIds: wanted,
        },
        tx,
      );
    });
    await this.send(created);
    return { email: created.email, expiresAt: created.expiresAt };
  }

  /**
   * The invitation in the caller's transaction; queue its email with `send()`
   * once that commits. An existing account gets an `invited` membership.
   */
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
    const userId = await this.users.findIdByEmail(normalized, tx);
    if (userId) {
      const status = await this.companies.membershipStatus(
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
      await this.companies.addMembership(
        { companyId, userId, status: 'invited', invitedBy },
        tx,
      );
    }
    const token = randomBytes(32).toString('base64url');
    const { expiresAt } = await this.invitations.replacePending(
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
    return { token, email: normalized, companyName, expiresAt };
  }

  /**
   * Pending, not expired invitations of the company, by id. The same fields
   * whether or not the email has an account; only roles still in the company.
   */
  async page(companyId: string, limit: number, after?: string) {
    const { items, nextCursor } = await this.invitations.page(
      companyId,
      limit,
      after,
    );
    const roles = await this.roles.names(companyId, [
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
    };
  }

  /**
   * Deletes a pending, not expired invitation of the company and the
   * `invited` membership of its email, if any (never an active or disabled
   * one). Cancelling drops its roles, so `grantor` must be able to assign each
   * one still in the company (403 `permission_escalation`). 404 otherwise,
   * whatever the reason.
   */
  async cancel(companyId: string, invitationId: string, grantor: Grantor) {
    await this.db.transaction(async (tx) => {
      // Same order as invite(): company, invitation, roles.
      await this.roles.lockCompany(companyId, tx);
      const invitation = await this.invitations.lockPending(
        companyId,
        invitationId,
        tx,
      );
      if (!invitation) throw invitationNotFound();
      assertMayAssign(
        grantor,
        await this.roles.lockForGrant(companyId, invitation.roleIds, tx),
      );
      await this.invitations.delete(companyId, invitationId, tx);
      const userId = await this.users.findIdByEmail(invitation.email, tx);
      if (userId) {
        await this.companies.removeInvitedMembership(companyId, userId, tx);
      }
    });
  }

  /**
   * A new link for a pending invitation of the company, expired or not, with
   * its roles still in the company; the previous link stops working.
   * `grantor` must be able to assign each of them (403
   * `permission_escalation`); 404 for an unknown or accepted id, or one of
   * another company. Rejects when the email cannot be queued.
   */
  async resend(
    companyId: string,
    invitationId: string,
    invitedBy: string,
    grantor: Grantor,
  ) {
    const company = await this.companies.findById(companyId);
    if (!company) throw invitationNotFound();
    const created = await this.db.transaction(async (tx) => {
      await this.roles.lockCompany(companyId, tx);
      const invitation = await this.invitations.lockPending(
        companyId,
        invitationId,
        tx,
        { expired: true },
      );
      if (!invitation) throw invitationNotFound();
      const found = await this.roles.lockForGrant(
        companyId,
        invitation.roleIds,
        tx,
      );
      assertMayAssign(grantor, found);
      return this.create(
        {
          companyId,
          companyName: company.name,
          email: invitation.email,
          invitedBy,
          roleIds: found.map((role) => role.id),
        },
        tx,
      );
    });
    await this.send(created);
    return { email: created.email, expiresAt: created.expiresAt };
  }

  /**
   * In the caller's transaction, after the account's email changed: its
   * `invited` memberships go, while their invitations stay pending to the
   * address they were sent to.
   */
  dropInvitedMemberships(userId: string, tx: Transaction) {
    return this.companies.removeInvitedMemberships(userId, tx);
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
  async accept(body: AcceptInvitationDto, caller: AuthUser | null) {
    const tokenHash = hashToken(body.token);
    const invitation = await this.invitations.findPending(tokenHash);
    if (!invitation) throw invalidInvitation();

    const userId = await this.users.findIdByEmail(invitation.email);
    if (userId) {
      return this.acceptAsMember(invitation, tokenHash, userId, caller);
    }
    return this.acceptWithNewAccount(invitation, tokenHash, body);
  }

  private async acceptAsMember(
    invitation: PendingInvitation,
    tokenHash: string,
    userId: string,
    caller: AuthUser | null,
  ) {
    if (!caller) throw signInRequired();
    if (caller.id !== userId) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        message: 'This invitation is for another email',
        code: 'invitation_email_mismatch',
      });
    }
    await this.db.transaction(async (tx) => {
      const claimed = await this.invitations.claim(
        invitation.companyId,
        tokenHash,
        tx,
      );
      if (!claimed) {
        throw invalidInvitation();
      }
      await this.join(invitation, userId, tx);
    });
    const owner = await this.users.findTokenOwner(userId);
    return this.issue(invitation.companyId, userId, owner?.tokenVersion ?? 0);
  }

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

    // A derived username lost to a concurrent sign-up is retried with the
    // next suffix; each attempt is its own transaction.
    for (let attempt = 0; attempt < USERNAME_ATTEMPTS; attempt++) {
      const candidate = username
        ? username
        : nextFreeUsername(base, await this.users.usernamesStartingWith(base));
      try {
        const created = await this.db.transaction(async (tx) => {
          const claimed = await this.invitations.claim(
            invitation.companyId,
            tokenHash,
            tx,
          );
          if (!claimed) {
            throw invalidInvitation();
          }
          const user = await this.users.createIfAbsent(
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
            if (await this.users.findIdByEmail(invitation.email, tx)) {
              throw signInRequired();
            }
            throw new UsernameCollision();
          }
          await this.join(invitation, user.user.id, tx);
          return user;
        });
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

  private async join(
    invitation: PendingInvitation,
    userId: string,
    tx: Transaction,
  ) {
    // A membership disabled since the invitation stays disabled.
    const active = await this.companies.activateMembership(
      invitation.companyId,
      userId,
      invitation.invitedBy,
      tx,
    );
    if (!active) throw invalidInvitation();
    await this.roles.grant(
      invitation.companyId,
      userId,
      invitation.roleIds,
      tx,
    );
  }

  private async issue(companyId: string, userId: string, tokenVersion: number) {
    const tokens = await this.tokens.issue(userId, {
      method: 'invitation',
      claims: { ver: tokenVersion },
    });
    return { companyId, ...tokens };
  }
}
