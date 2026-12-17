import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Authenticate, CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { UsesRefreshCookie } from '#/modules/auth/decorators/uses-refresh-cookie.decorator';
import {
  ORIGIN_NOT_ALLOWED_DESCRIPTION,
  REFRESH_COOKIE_SET,
} from '#/modules/auth/utils/refresh-cookie';
import type { AuthUser } from '#/modules/authorization/auth-user';
import { AcceptInvitationDto } from '#/modules/invitation/dto/accept-invitation.dto';
import { AcceptInvitationResponseDto } from '#/modules/invitation/dto/accept-invitation-response.dto';
import { InvitationService } from '#/modules/invitation/invitation.service';
import { ApiErrorResponse } from '#/platform/openapi/api-error-response';
import { tooManyRequests } from '#/platform/openapi/error-descriptions';

@ApiTags('invitations')
@Controller('invitations')
export class InvitationController {
  constructor(private readonly invitationService: InvitationService) {}

  // One route for both cases: the link does not say whether the email has an
  // account, so the client posts the token with whatever session it has.
  @ApiOperation({
    summary: 'Accept an invitation with the token from its link',
    description:
      'The bearer token is optional. When the invited email has no account, `password` is required: the account is created with the email verified, joins the company and gets a token pair (no personal company). When it has one, the caller must be signed in as that email: the membership is activated and the password is not changed. Either way the refresh token goes in the httpOnly `refresh_token` cookie (with `X-Auth-Transport: body`, in the body and no cookie); when it sets the cookie, an `Origin` header must be in `CORS_ORIGINS`. Links are single use and expire in 72 h; a newer invitation to the same email replaces the older.',
  })
  @ApiOkResponse({
    description: 'Joined the company',
    type: AcceptInvitationResponseDto,
    headers: REFRESH_COOKIE_SET,
  })
  @ApiErrorResponse(
    400,
    'Invalid body, an unknown, used, expired or replaced invitation (`code: invalid_invitation`), or no password for a new account (`code: password_required`)',
  )
  @ApiErrorResponse(
    401,
    'The email has an account: sign in as it first (`code: sign_in_required`); or an invalid bearer token',
  )
  @ApiErrorResponse(
    403,
    `Signed in as another email (\`code: invitation_email_mismatch\`); or ${ORIGIN_NOT_ALLOWED_DESCRIPTION}`,
  )
  @ApiErrorResponse(409, 'The chosen username is taken (`code: username_taken`)')
  @ApiErrorResponse(429, tooManyRequests(10, 'minute'))
  @ApiBearerAuth()
  @Authenticate({ optional: true })
  @Can.Anyone()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UsesRefreshCookie('issue')
  @Post('accept')
  @HttpCode(200)
  accept(
    @CurrentUser() user: AuthUser | null,
    @Body() body: AcceptInvitationDto,
  ): Promise<AcceptInvitationResponseDto> {
    return this.invitationService.accept(body, user);
  }
}
