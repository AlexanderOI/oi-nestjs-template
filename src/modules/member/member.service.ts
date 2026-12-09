import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { Database, Executor, Transaction } from '#/database';
import { AuthService } from '#/modules/auth/auth.service';
import { InvitationService } from '#/modules/company/invitation.service';
import {
  type Member,
  type MemberFilter,
  MemberRepository,
} from '#/modules/member/member.repository';
import {
  assertMayAssign,
  type Grantor,
  invalidRoles,
} from '#/modules/role/escalation';
import { RoleRepository } from '#/modules/role/role.repository';

/** The caller in its active company. */
export interface MemberCaller extends Grantor {
  id: string;
  companyId: string;
}

const notFound = () => new NotFoundException('Member not found');

const conflict = (message: string, code: string) =>
  new ConflictException({ statusCode: 409, error: 'Conflict', message, code });

const invitationPending = () =>
  conflict('This member has not accepted the invitation yet', 'invitation_pending');

function assertNotSelf(caller: MemberCaller, userId: string) {
  if (caller.id !== userId) return;
  throw new ForbiddenException({
    statusCode: 403,
    error: 'Forbidden',
    message:
      'You cannot do this to yourself: use /auth/me and /auth/change-password',
    code: 'self_action_forbidden',
  });
}

@Injectable()
export class MemberService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly members: MemberRepository,
    private readonly roles: RoleRepository,
    private readonly invitations: InvitationService,
    private readonly auth: AuthService,
  ) {}

  page(companyId: string, filter: MemberFilter) {
    return this.members.page(companyId, filter);
  }

  async findOne(companyId: string, userId: string): Promise<Member> {
    const member = await this.members.findOne(companyId, userId);
    if (!member) throw notFound();
    return member;
  }

  // Queueing the email happens after the invitation commits; when it fails
  // the request answers 500 and a retry replaces the invitation.
  invite(caller: MemberCaller, email: string, roleIds: string[]) {
    return this.invitations.invite(
      caller.companyId,
      email,
      caller.id,
      roleIds,
      caller,
    );
  }

  // A new link with the roles of the pending invitation (those still in the
  // company); the previous link stops working.
  async resend(caller: MemberCaller, userId: string) {
    const member = await this.findOne(caller.companyId, userId);
    const pending =
      member.status === 'invited'
        ? await this.invitations.pendingRoleIds(caller.companyId, member.email)
        : null;
    if (pending === null) {
      throw conflict('This member has no pending invitation', 'not_invited');
    }
    return this.invitations.invite(
      caller.companyId,
      member.email,
      caller.id,
      await this.roles.idsInCompany(caller.companyId, pending),
      caller,
    );
  }

  // Each role added or removed must be one the caller may assign; roles kept
  // are not checked.
  async setRoles(
    caller: MemberCaller,
    userId: string,
    roleIds: string[],
  ): Promise<Member> {
    assertNotSelf(caller, userId);
    const { companyId } = caller;
    return this.db.transaction(async (tx) => {
      await this.roles.lockCompany(companyId, tx);
      const status = await this.members.lockStatus(companyId, userId, tx);
      if (status === null) throw notFound();
      if (status === 'invited') throw invitationPending();
      const current = await this.roles.memberRoleIds(companyId, userId, tx);
      const wanted = [...new Set(roleIds.map((id) => id.toLowerCase()))];
      const found = await this.roles.lockForGrant(
        companyId,
        [...new Set([...current, ...wanted])],
        tx,
      );
      if (!wanted.every((id) => found.some((role) => role.id === id))) {
        throw invalidRoles();
      }
      assertMayAssign(
        caller,
        found.filter((role) => current.includes(role.id) !== wanted.includes(role.id)),
      );
      const admin = found.find((role) => role.isSystem);
      if (
        status === 'active' &&
        admin &&
        current.includes(admin.id) &&
        !wanted.includes(admin.id)
      ) {
        await this.assertAnotherAdmin(companyId, userId, tx);
      }
      await this.roles.replaceMemberRoles(companyId, userId, wanted, tx);
      return (await this.members.findOne(companyId, userId, tx))!;
    });
  }

  // Only this membership: the account, its tokens and its other companies are
  // untouched. Access ends at once because every request with X-Company-Id
  // checks the membership.
  async deactivate(caller: MemberCaller, userId: string): Promise<Member> {
    assertNotSelf(caller, userId);
    const { companyId } = caller;
    return this.db.transaction(async (tx) => {
      await this.roles.lockCompany(companyId, tx);
      const status = await this.members.lockStatus(companyId, userId, tx);
      if (status === null) throw notFound();
      if (status === 'invited') throw invitationPending();
      if (status === 'active') {
        const held = await this.heldRoles(caller, userId, tx);
        if (held.some((role) => role.isSystem)) {
          await this.assertAnotherAdmin(companyId, userId, tx);
        }
        await this.members.setStatus(companyId, userId, 'disabled', tx);
      }
      return (await this.members.findOne(companyId, userId, tx))!;
    });
  }

  async reactivate(caller: MemberCaller, userId: string): Promise<Member> {
    assertNotSelf(caller, userId);
    const { companyId } = caller;
    return this.db.transaction(async (tx) => {
      const status = await this.members.lockStatus(companyId, userId, tx);
      if (status === null) throw notFound();
      if (status === 'invited') throw invitationPending();
      if (status === 'disabled') {
        await this.heldRoles(caller, userId, tx);
        await this.members.setStatus(companyId, userId, 'active', tx);
      }
      return (await this.members.findOne(companyId, userId, tx))!;
    });
  }

  // The link goes to the member's own email; the caller never sees it.
  async passwordReset(caller: MemberCaller, userId: string) {
    assertNotSelf(caller, userId);
    const member = await this.findOne(caller.companyId, userId);
    if (member.status === 'invited') throw invitationPending();
    await this.heldRoles(caller, userId);
    this.auth.forgotPassword(member.email);
  }

  // Turning a member off or on, or resetting their password, is refused to
  // whoever could not assign every role the member holds.
  private async heldRoles(
    caller: MemberCaller,
    userId: string,
    db: Executor = this.db,
  ) {
    const held = await this.roles.lockForGrant(
      caller.companyId,
      await this.roles.memberRoleIds(caller.companyId, userId, db),
      db,
    );
    assertMayAssign(caller, held);
    return held;
  }

  private async assertAnotherAdmin(
    companyId: string,
    userId: string,
    tx: Transaction,
  ) {
    if ((await this.members.otherActiveAdmins(companyId, userId, tx)) > 0) {
      return;
    }
    throw conflict(
      'The company must keep at least one active Admin',
      'last_admin',
    );
  }
}
