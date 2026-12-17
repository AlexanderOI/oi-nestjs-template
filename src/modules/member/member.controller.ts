import {
  Body,
  Controller,
  Delete,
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
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '#/modules/authorization/auth-user';
import { companyRequired } from '#/modules/authorization/company-header';
import { RequirePermission } from '#/modules/authorization/require-permission.decorator';
import {
  BAD_ID,
  forbidden,
  NO_COMPANY,
} from '#/modules/authorization/utils/error-descriptions';
import { InviteMemberDto } from '#/modules/member/dto/invite-member.dto';
import { ListInvitationsQueryDto } from '#/modules/member/dto/list-invitations-query.dto';
import { ListMembersQueryDto } from '#/modules/member/dto/list-members-query.dto';
import {
  InvitationResponseDto,
  MemberPageResponseDto,
  MemberResponseDto,
} from '#/modules/member/dto/member-response.dto';
import { MemberRolesDto } from '#/modules/member/dto/member-roles.dto';
import { PendingInvitationPageResponseDto } from '#/modules/member/dto/pending-invitation-response.dto';
import {
  type MemberCaller,
  MemberService,
} from '#/modules/member/member.service';
import { ApiErrorResponse } from '#/platform/openapi/api-error-response';
import {
  GLOBAL_LIMIT,
  INVALID_PAGINATION,
  NO_TOKEN,
  tooManyRequests,
} from '#/platform/openapi/error-descriptions';

const HOUR_IN_MS = 60 * 60_000;
const NOT_FOUND = 'Not a member of the company (someone invited is not one yet)';
const ESCALATION =
  ', or the member holds a role the caller could not assign: a permission the caller lacks, or the Admin role to a non-Admin (`code: permission_escalation`)';
const SELF = ', or the member is the caller (`code: self_action_forbidden`)';
const LAST_ADMIN =
  'It would leave the company without an active Admin (`code: last_admin`)';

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
  constructor(private readonly memberService: MemberService) {}

  @ApiOperation({
    summary: "The company's members",
    description:
      'Active and disabled members, the newest memberships first unless `sort` says otherwise (`createdAt` of the membership, `name` or `email`, ignoring case; `-` for descending). Pass `nextCursor` (a user id) as `after`, with the same `sort` and filters, for the next page, or `page` to jump to a page; `total` counts the members matching the filters. Someone invited is not a member until they accept, whether or not their email has an account: see GET /users/invitations.',
  })
  @ApiOkResponse({ type: MemberPageResponseDto })
  @ApiErrorResponse(400, `${INVALID_PAGINATION}, an invalid filter, or ${NO_COMPANY}`)
  @ApiErrorResponse(403, forbidden('users.view'))
  @RequirePermission('users.view')
  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query() query: ListMembersQueryDto,
  ): Promise<MemberPageResponseDto> {
    return this.memberService.page(caller(user).companyId, query);
  }

  // Before ':userId', which would take 'invitations' as an id.
  @ApiOperation({
    summary: "The company's pending invitations",
    description:
      'Not accepted and not expired, to emails with or without an account (the same fields either way), the last sent first unless `sort` says otherwise (`createdAt` or `email`; `-` for descending); `q` keeps the emails that contain it, ignoring case. Pass `nextCursor` (an invitation id) as `after`, with the same `sort` and `q`, for the next page, or `page` to jump to a page; `total` counts the pending invitations matching `q`.',
  })
  @ApiOkResponse({ type: PendingInvitationPageResponseDto })
  @ApiErrorResponse(400, `${INVALID_PAGINATION}, or ${NO_COMPANY}`)
  @ApiErrorResponse(403, forbidden('users.view'))
  @RequirePermission('users.view')
  @Get('invitations')
  invitations(
    @CurrentUser() user: AuthUser,
    @Query() query: ListInvitationsQueryDto,
  ): Promise<PendingInvitationPageResponseDto> {
    return this.memberService.pendingInvitations(caller(user).companyId, query);
  }

  @ApiOperation({
    summary: 'Cancel a pending invitation',
    description:
      'Its link stops working (400 `invalid_invitation`) and an `invited` membership of its email is removed; an active or disabled one stays. Cancelling drops the roles it would grant, so the caller must be able to assign each one still in the company.',
  })
  @ApiNoContentResponse({ description: 'Cancelled' })
  @ApiErrorResponse(400, BAD_ID)
  @ApiErrorResponse(
    403,
    forbidden(
      'users.create',
      ', or a role of the invitation the caller could not assign: a permission the caller lacks, or the Admin role by a non-Admin (`code: permission_escalation`)',
    ),
  )
  @ApiErrorResponse(
    404,
    'No pending invitation with this id in the company: unknown, accepted, expired or of another company',
  )
  @RequirePermission('users.create')
  @Delete('invitations/:invitationId')
  @HttpCode(204)
  cancelInvitation(
    @CurrentUser() user: AuthUser,
    @Param('invitationId', ParseUUIDPipe) invitationId: string,
  ): Promise<void> {
    return this.memberService.cancelInvitation(caller(user), invitationId.toLowerCase());
  }

  @ApiOperation({
    summary: 'Send a pending invitation a new link',
    description:
      'Also for an expired one: a new 72 h link with the roles of the invitation still in the company; the previous link stops working. 500 when the email cannot be queued: retry.',
  })
  @ApiOkResponse({ type: InvitationResponseDto })
  @ApiErrorResponse(400, BAD_ID)
  @ApiErrorResponse(
    403,
    forbidden(
      'users.create',
      ', or a role of the invitation the caller could not assign: a permission the caller lacks, or the Admin role by a non-Admin (`code: permission_escalation`)',
    ),
  )
  @ApiErrorResponse(
    404,
    'No pending invitation with this id in the company: unknown, accepted or of another company',
  )
  @ApiErrorResponse(
    409,
    'The email now belongs to an active member (`code: already_member`) or a deactivated one (`code: member_disabled`)',
  )
  @RequirePermission('users.create')
  @Post('invitations/:invitationId/resend')
  @HttpCode(200)
  resendInvitation(
    @CurrentUser() user: AuthUser,
    @Param('invitationId', ParseUUIDPipe) invitationId: string,
  ): Promise<InvitationResponseDto> {
    return this.memberService.resendInvitation(caller(user), invitationId.toLowerCase());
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
    return this.memberService.findOne(caller(user).companyId, userId.toLowerCase());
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
    return this.memberService.invite(caller(user), body.email, body.roleIds);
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
  @ApiErrorResponse(409, LAST_ADMIN)
  @RequirePermission('users.edit')
  @Put(':userId/roles')
  setRoles(
    @CurrentUser() user: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: MemberRolesDto,
  ): Promise<MemberResponseDto> {
    return this.memberService.setRoles(caller(user), userId.toLowerCase(), body.roleIds);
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
  @ApiErrorResponse(409, LAST_ADMIN)
  @RequirePermission('users.delete')
  @Post(':userId/deactivate')
  @HttpCode(200)
  deactivate(
    @CurrentUser() user: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<MemberResponseDto> {
    return this.memberService.deactivate(caller(user), userId.toLowerCase());
  }

  @ApiOperation({
    summary: 'Reactivate a member',
    description: 'With the roles they had. Already active: no change.',
  })
  @ApiOkResponse({ type: MemberResponseDto })
  @ApiErrorResponse(400, BAD_ID)
  @ApiErrorResponse(403, forbidden('users.edit', `${SELF}${ESCALATION}`))
  @ApiErrorResponse(404, NOT_FOUND)
  @RequirePermission('users.edit')
  @Post(':userId/reactivate')
  @HttpCode(200)
  reactivate(
    @CurrentUser() user: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<MemberResponseDto> {
    return this.memberService.reactivate(caller(user), userId.toLowerCase());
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
  @ApiErrorResponse(429, tooManyRequests(3, 'hour'))
  @RequirePermission('users.edit')
  @Throttle({ default: { limit: 3, ttl: HOUR_IN_MS } })
  @Post(':userId/password-reset')
  @HttpCode(202)
  passwordReset(
    @CurrentUser() user: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<void> {
    return this.memberService.passwordReset(caller(user), userId.toLowerCase());
  }
}
