import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { Database, Executor, Transaction } from '#/database';
import { AuditAction } from '#/modules/audit/audit-actions';
import { AuditService } from '#/modules/audit/audit.service';
import { AuthService } from '#/modules/auth/auth.service';
import { InvitationService } from '#/modules/invitation/invitation.service';
import {
  type Member,
  MemberRepository,
} from '#/modules/member/member.repository';
import {
  assertMayAssign,
  type Grantor,
  invalidRoles,
} from '#/modules/role/utils/escalation';
import { RoleRepository } from '#/modules/role/role.repository';
import { roleRefs } from '#/modules/role/utils/snapshot';
import type { InvitationSort } from '#/modules/invitation/utils/invitation-sorts';
import type { ListInvitationsQueryDto } from '#/modules/member/dto/list-invitations-query.dto';
import type {
  ListMembersQueryDto,
  MemberSort,
} from '#/modules/member/dto/list-members-query.dto';
import { mapInvalidCursor, pageWindow } from '#/platform/pagination/pagination';

export interface MemberCaller extends Grantor {
  id: string;
  companyId: string;
}

const notFound = () => new NotFoundException('Member not found');

const conflict = (message: string, code: string) =>
  new ConflictException({ statusCode: 409, error: 'Conflict', message, code });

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
    private readonly memberRepository: MemberRepository,
    private readonly roleRepository: RoleRepository,
    private readonly invitationService: InvitationService,
    private readonly authService: AuthService,
    private readonly auditService: AuditService,
  ) {}

  page(companyId: string, query: ListMembersQueryDto) {
    return this.memberRepository
      .page(companyId, pageWindow<MemberSort>(query), { status: query.status })
      .catch(mapInvalidCursor);
  }

  async findOne(companyId: string, userId: string): Promise<Member> {
    const member = await this.memberRepository.findOne(companyId, userId);
    if (!member) throw notFound();

    return member;
  }

  pendingInvitations(companyId: string, query: ListInvitationsQueryDto) {
    return this.invitationService
      .page(companyId, pageWindow<InvitationSort>(query))
      .catch(mapInvalidCursor);
  }

  cancelInvitation(caller: MemberCaller, invitationId: string) {
    return this.invitationService.cancel(caller.companyId, invitationId, caller);
  }

  resendInvitation(caller: MemberCaller, invitationId: string) {
    return this.invitationService.resend(
      caller.companyId,
      invitationId,
      caller.id,
      caller,
    );
  }

  invite(caller: MemberCaller, email: string, roleIds: string[]) {
    return this.invitationService.invite(
      caller.companyId,
      email,
      caller.id,
      roleIds,
      caller,
    );
  }

  async setRoles(
    caller: MemberCaller,
    userId: string,
    roleIds: string[],
  ): Promise<Member> {
    assertNotSelf(caller, userId);
    const { companyId } = caller;

    const { member, before, after } = await this.db.transaction(async (tx) => {
      await this.roleRepository.lockCompany(companyId, tx);
      const status = await this.memberRepository.lockStatus(companyId, userId, tx);
      if (status === null) throw notFound();

      const current = await this.roleRepository.memberRoleIds(companyId, userId, tx);
      const wanted = [...new Set(roleIds.map((id) => id.toLowerCase()))];
      const found = await this.roleRepository.lockForGrant(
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

      await this.roleRepository.replaceMemberRoles(companyId, userId, wanted, tx);
      const updated = await this.memberRepository.findOne(
        companyId,
        userId,
        tx,
      );

      return {
        member: updated!,
        before: found.filter((role) => current.includes(role.id)),
        after: found.filter((role) => wanted.includes(role.id)),
      };
    });

    this.auditService.record({
      action: AuditAction.UPDATE_USER_ROLES,
      userId: caller.id,
      companyId,
      entityId: userId,
      before: { roles: roleRefs(before) },
      after: { roles: roleRefs(after) },
    });

    return member;
  }

  // Only this membership: the account and its tokens are untouched, and access
  // ends because every request with X-Company-Id checks the membership.
  async deactivate(caller: MemberCaller, userId: string): Promise<Member> {
    assertNotSelf(caller, userId);
    const { companyId } = caller;

    const { member, status } = await this.db.transaction(async (tx) => {
      await this.roleRepository.lockCompany(companyId, tx);
      const status = await this.memberRepository.lockStatus(companyId, userId, tx);
      if (status === null) throw notFound();

      if (status === 'active') {
        const held = await this.heldRoles(caller, userId, tx);

        if (held.some((role) => role.isSystem)) {
          await this.assertAnotherAdmin(companyId, userId, tx);
        }

        await this.memberRepository.setStatus(companyId, userId, 'disabled', tx);
      }

      const updated = await this.memberRepository.findOne(
        companyId,
        userId,
        tx,
      );

      return { member: updated!, status };
    });

    this.auditService.record({
      action: AuditAction.DEACTIVATE_USER,
      userId: caller.id,
      companyId,
      entityId: userId,
      before: { status },
      after: { status: 'disabled' },
    });

    return member;
  }

  async reactivate(caller: MemberCaller, userId: string): Promise<Member> {
    assertNotSelf(caller, userId);
    const { companyId } = caller;

    const { member, status } = await this.db.transaction(async (tx) => {
      const status = await this.memberRepository.lockStatus(companyId, userId, tx);
      if (status === null) throw notFound();

      if (status === 'disabled') {
        await this.heldRoles(caller, userId, tx);
        await this.memberRepository.setStatus(companyId, userId, 'active', tx);
      }

      const updated = await this.memberRepository.findOne(
        companyId,
        userId,
        tx,
      );

      return { member: updated!, status };
    });

    this.auditService.record({
      action: AuditAction.REACTIVATE_USER,
      userId: caller.id,
      companyId,
      entityId: userId,
      before: { status },
      after: { status: 'active' },
    });

    return member;
  }

  async passwordReset(caller: MemberCaller, userId: string) {
    assertNotSelf(caller, userId);
    const member = await this.findOne(caller.companyId, userId);
    await this.heldRoles(caller, userId);

    this.authService.forgotPassword(member.email);

    this.auditService.record({
      action: AuditAction.RESET_USER_PASSWORD,
      userId: caller.id,
      companyId: caller.companyId,
      entityId: userId,
    });
  }

  // Turning a member off or on, or resetting their password, is refused to
  // whoever could not assign every role the member holds.
  private async heldRoles(
    caller: MemberCaller,
    userId: string,
    db: Executor = this.db,
  ) {
    const held = await this.roleRepository.lockForGrant(
      caller.companyId,
      await this.roleRepository.memberRoleIds(caller.companyId, userId, db),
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
    if ((await this.roleRepository.otherActiveAdmins(companyId, userId, tx)) > 0) {
      return;
    }

    throw conflict(
      'The company must keep at least one active Admin',
      'last_admin',
    );
  }
}
