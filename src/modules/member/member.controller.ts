import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '#/modules/authorization/auth-user';
import { companyRequired } from '#/modules/authorization/company-header';
import { RequirePermission } from '#/modules/authorization/require-permission.decorator';
import { InviteMemberDto } from '#/modules/member/dto/invite-member.dto';
import { ListMembersQueryDto } from '#/modules/member/dto/list-members-query.dto';
import {
  InvitationResponseDto,
  MemberPageResponseDto,
  MemberResponseDto,
} from '#/modules/member/dto/member-response.dto';
import { MemberRolesDto } from '#/modules/member/dto/member-roles.dto';
import {
  type MemberCaller,
  MemberService,
} from '#/modules/member/member.service';
import { ApiErrorResponse } from '#/platform/openapi/api-error-response';

const HOUR = 60 * 60_000;
const NO_TOKEN =
  'Missing, invalid or expired access token (`code: missing_credentials` when there is none)';
const GLOBAL_LIMIT =
  'Too many requests: THROTTLE_LIMIT per minute (default 100)';
const NO_COMPANY =
  'No X-Company-Id (`code: company_required`) or not a UUID (`code: invalid_company_id`)';
const BAD_ID = `The id is not a UUID, or ${NO_COMPANY}`;
const NOT_FOUND = 'Not a member of the company';
const forbidden = (permission: string, extra = '') =>
  `No \`${permission}\` in the company, not a member (\`code: not_a_member\`) or deactivated company (\`code: company_inactive\`)${extra}`;
const ESCALATION =
  ', or the member holds a role the caller could not assign: a permission the caller lacks, or the Admin role to a non-Admin (`code: permission_escalation`)';
const SELF = ', or the member is the caller (`code: self_action_forbidden`)';
const PENDING =
  'The member has not accepted the invitation yet (`code: invitation_pending`)';
const LAST_ADMIN =
  ', or it would leave the company without an active Admin (`code: last_admin`)';

// RequirePermission() refuses a company permission without X-Company-Id.
function caller(user: AuthUser): MemberCaller {
  if (user.companyId === null) throw companyRequired();
  return {
    id: user.id,
    companyId: user.companyId,
    isPlatformAdmin: user.isPlatformAdmin,
    roles: user.roles,
    permissions: user.permissions,
  };
}

@ApiTags('users')
@ApiBearerAuth()
@ApiErrorResponse(401, NO_TOKEN)
@ApiErrorResponse(429, GLOBAL_LIMIT)
@Controller('users')
export class MemberController {
  constructor(private readonly members: MemberService) {}

  @ApiOperation({
    summary: "The company's members",
    description:
      'Active, disabled and invited members (existing accounts invited to the company), ordered by user id; pass `nextCursor` as `after` for the next page. An invitation to an email without an account is not a member until accepted.',
  })
  @ApiOkResponse({ type: MemberPageResponseDto })
  @ApiErrorResponse(400, `Invalid query, or ${NO_COMPANY}`)
  @ApiErrorResponse(403, forbidden('users.view'))
  @RequirePermission('users.view')
  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query() query: ListMembersQueryDto,
  ): Promise<MemberPageResponseDto> {
    return this.members.page(caller(user).companyId, query);
  }

  @ApiOperation({ summary: 'A member of the company' })
  @ApiOkResponse({ type: MemberResponseDto })
  @ApiErrorResponse(400, BAD_ID)
  @ApiErrorResponse(403, forbidden('users.view'))
  @ApiErrorResponse(404, NOT_FOUND)
  @RequirePermission('users.view')
  @Get(':userId')
  findOne(
    @CurrentUser() user: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<MemberResponseDto> {
    return this.members.findOne(caller(user).companyId, userId.toLowerCase());
  }

  @ApiOperation({
    summary: 'Invite someone to the company',
    description:
      'Emails a 72 h single-use link; the roles are granted on acceptance. No password is ever set here: a new account chooses it when accepting. Inviting the same email again replaces the pending invitation (the previous link stops working). The invitation is kept when the email cannot be queued (500): retry.',
  })
  @ApiCreatedResponse({ type: InvitationResponseDto })
  @ApiErrorResponse(
    400,
    `Invalid body, a role outside the company (\`code: invalid_roles\`), or ${NO_COMPANY}`,
  )
  @ApiErrorResponse(
    403,
    forbidden(
      'users.create',
      ', or a role the caller could not assign, given or dropped from the pending invitation it replaces (`code: permission_escalation`)',
    ),
  )
  @ApiErrorResponse(
    409,
    'Already an active member (`code: already_member`), or deactivated: reactivate them instead (`code: member_disabled`)',
  )
  @RequirePermission('users.create')
  @Post()
  invite(
    @CurrentUser() user: AuthUser,
    @Body() body: InviteMemberDto,
  ): Promise<InvitationResponseDto> {
    return this.members.invite(caller(user), body.email, body.roleIds);
  }

  @ApiOperation({
    summary: 'Send a new invitation link',
    description:
      'For an invited member: a new 72 h link with the roles of the pending invitation; the previous link stops working.',
  })
  @ApiOkResponse({ type: InvitationResponseDto })
  @ApiErrorResponse(400, BAD_ID)
  @ApiErrorResponse(
    403,
    forbidden(
      'users.create',
      ', or a role of the invitation the caller could not assign (`code: permission_escalation`)',
    ),
  )
  @ApiErrorResponse(404, NOT_FOUND)
  @ApiErrorResponse(
    409,
    'Not invited, or no pending invitation left (`code: not_invited`)',
  )
  @RequirePermission('users.create')
  @Post(':userId/invitation')
  @HttpCode(200)
  resend(
    @CurrentUser() user: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<InvitationResponseDto> {
    return this.members.resend(caller(user), userId.toLowerCase());
  }

  @ApiOperation({
    summary: "Replace a member's roles",
    description:
      'Takes effect on the next request. The caller must be able to assign every role added or removed; roles kept are not checked.',
  })
  @ApiOkResponse({ type: MemberResponseDto })
  @ApiErrorResponse(
    400,
    `Invalid body or id, a role outside the company (\`code: invalid_roles\`), or ${NO_COMPANY}`,
  )
  @ApiErrorResponse(
    403,
    forbidden(
      'users.edit',
      `${SELF}, or a role the caller could not assign (\`code: permission_escalation\`)`,
    ),
  )
  @ApiErrorResponse(404, NOT_FOUND)
  @ApiErrorResponse(409, `${PENDING}${LAST_ADMIN}`)
  @RequirePermission('users.edit')
  @Put(':userId/roles')
  setRoles(
    @CurrentUser() user: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: MemberRolesDto,
  ): Promise<MemberResponseDto> {
    return this.members.setRoles(caller(user), userId.toLowerCase(), body.roleIds);
  }

  @ApiOperation({
    summary: 'Deactivate a member',
    description:
      'In this company only: requests with its X-Company-Id answer 403 `not_a_member` at once, while the account, its sessions and its other companies keep working. Roles and history stay; reactivate to undo. Already disabled: no change.',
  })
  @ApiOkResponse({ type: MemberResponseDto })
  @ApiErrorResponse(400, BAD_ID)
  @ApiErrorResponse(403, forbidden('users.delete', `${SELF}${ESCALATION}`))
  @ApiErrorResponse(404, NOT_FOUND)
  @ApiErrorResponse(409, `${PENDING}${LAST_ADMIN}`)
  @RequirePermission('users.delete')
  @Post(':userId/deactivate')
  @HttpCode(200)
  deactivate(
    @CurrentUser() user: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<MemberResponseDto> {
    return this.members.deactivate(caller(user), userId.toLowerCase());
  }

  @ApiOperation({
    summary: 'Reactivate a member',
    description: 'With the roles they had. Already active: no change.',
  })
  @ApiOkResponse({ type: MemberResponseDto })
  @ApiErrorResponse(400, BAD_ID)
  @ApiErrorResponse(403, forbidden('users.edit', `${SELF}${ESCALATION}`))
  @ApiErrorResponse(404, NOT_FOUND)
  @ApiErrorResponse(409, PENDING)
  @RequirePermission('users.edit')
  @Post(':userId/reactivate')
  @HttpCode(200)
  reactivate(
    @CurrentUser() user: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<MemberResponseDto> {
    return this.members.reactivate(caller(user), userId.toLowerCase());
  }

  @ApiOperation({
    summary: 'Email a member a password reset link',
    description:
      "The forgot-password link (1 h), sent to the member's own email in the background; the caller never sees or sets a password. Limited like forgot-password: 3 per hour per caller.",
  })
  @ApiAcceptedResponse({ description: 'The link is on its way' })
  @ApiErrorResponse(400, BAD_ID)
  @ApiErrorResponse(403, forbidden('users.edit', `${SELF}${ESCALATION}`))
  @ApiErrorResponse(404, NOT_FOUND)
  @ApiErrorResponse(409, PENDING)
  @ApiErrorResponse(429, 'Too many requests: 3 per hour')
  @RequirePermission('users.edit')
  @Throttle({ default: { limit: 3, ttl: HOUR } })
  @Post(':userId/password-reset')
  @HttpCode(202)
  passwordReset(
    @CurrentUser() user: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<void> {
    return this.members.passwordReset(caller(user), userId.toLowerCase());
  }
}
