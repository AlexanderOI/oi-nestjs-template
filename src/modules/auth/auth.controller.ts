import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Patch,
  Post,
  Put,
  UploadedFile,
} from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { StoredUpload } from '@nestjs/storage';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from '#/modules/auth/auth.service';
import { RefreshCookie } from '#/modules/auth/decorators/refresh-cookie.decorator';
import { UsesRefreshCookie } from '#/modules/auth/decorators/uses-refresh-cookie.decorator';
import { AuthTokensResponseDto } from '#/modules/auth/dto/auth-tokens-response.dto';
import { AuthUserResponseDto } from '#/modules/auth/dto/auth-user-response.dto';
import { ChangeEmailDto } from '#/modules/auth/dto/change-email.dto';
import { ChangePasswordDto } from '#/modules/auth/dto/change-password.dto';
import { DeleteAccountDto } from '#/modules/auth/dto/delete-account.dto';
import { ForgotPasswordDto } from '#/modules/auth/dto/forgot-password.dto';
import { RefreshTokenDto } from '#/modules/auth/dto/refresh-token.dto';
import { ResetPasswordDto } from '#/modules/auth/dto/reset-password.dto';
import { SignInDto } from '#/modules/auth/dto/sign-in.dto';
import { SignUpDto } from '#/modules/auth/dto/sign-up.dto';
import { TokenDto } from '#/modules/auth/dto/token.dto';
import { UpdateProfileDto } from '#/modules/auth/dto/update-profile.dto';
import { UserResponseDto } from '#/modules/auth/dto/user-response.dto';
import {
  AVATAR_FIELD,
  AVATAR_FOLDER,
  AVATAR_TYPES,
  MAX_AVATAR_SIZE,
} from '#/modules/auth/utils/avatar';
import {
  ORIGIN_NOT_ALLOWED_DESCRIPTION,
  REFRESH_COOKIE_CLEARED,
  REFRESH_COOKIE_SET,
} from '#/modules/auth/utils/refresh-cookie';
import type { AuthUser } from '#/modules/authorization/auth-user';
import { ApiCompanyHeader } from '#/modules/authorization/company-header';
import { ApiErrorResponse } from '#/platform/openapi/api-error-response';
import {
  EMAIL_NOT_QUEUED,
  GLOBAL_LIMIT,
  NO_TOKEN,
  tooManyRequests,
  VALIDATION_FAILED,
} from '#/platform/openapi/error-descriptions';
import { PUBLIC_DISK } from '#/platform/storage/storage.config';
import { UploadFile } from '#/platform/storage/upload-file.decorator';

const HOUR_IN_MS = 60 * 60_000;

const MISSING_REFRESH_TOKEN_DESCRIPTION =
  'Neither the `refresh_token` cookie nor `refreshToken` (`code: missing_refresh_token`)';

@ApiTags('auth')
@Can.Anyone()
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @ApiOperation({
    summary: 'Create an account',
    description:
      'Also creates the user\'s personal company, named after the username (slug from it, with a -2, -3… suffix when taken), with the user as its Admin: GET /companies/mine lists it. Queues a verification email. With `REQUIRE_EMAIL_VERIFICATION=true` the account cannot sign in until its email is verified. `SIGNUP_ENABLED=false` turns sign-up off.',
  })
  @ApiCreatedResponse({ description: 'The new user', type: UserResponseDto })
  @ApiErrorResponse(400, VALIDATION_FAILED)
  @ApiErrorResponse(403, 'Sign-up is off (`code: signup_disabled`)')
  @ApiErrorResponse(409, 'Email or username already registered')
  @ApiErrorResponse(429, tooManyRequests(10, 'hour'))
  @Public()
  @Throttle({ default: { limit: 10, ttl: HOUR_IN_MS } })
  @Post('sign-up')
  signUp(@Body() body: SignUpDto): Promise<UserResponseDto> {
    return this.authService.signUp(body);
  }

  @ApiOperation({
    summary: 'Sign in with email and password',
    description:
      'Returns an access token (15 minutes) in the body and a refresh token (30 days) in the httpOnly `refresh_token` cookie; with `X-Auth-Transport: body`, in the body and no cookie. When it sets the cookie, an `Origin` header must be in `CORS_ORIGINS`; server-side calls (Next.js SSR) send none. With `REQUIRE_EMAIL_VERIFICATION=true` an unverified account gets 403 `email_not_verified`.',
  })
  @ApiOkResponse({
    description: 'Signed in',
    type: AuthTokensResponseDto,
    headers: REFRESH_COOKIE_SET,
  })
  @ApiErrorResponse(400, VALIDATION_FAILED)
  @ApiErrorResponse(401, 'Invalid email or password')
  @ApiErrorResponse(
    403,
    `Email not verified (\`code: email_not_verified\`), only with \`REQUIRE_EMAIL_VERIFICATION=true\`; or ${ORIGIN_NOT_ALLOWED_DESCRIPTION}`,
  )
  @ApiErrorResponse(429, tooManyRequests(5, 'minute'))
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UsesRefreshCookie('issue')
  @Post('sign-in')
  @HttpCode(200)
  signIn(@Body() body: SignInDto): Promise<AuthTokensResponseDto> {
    return this.authService.signIn(body);
  }

  @ApiOperation({
    summary: 'Exchange a refresh token for a new pair',
    description:
      'Reads the `refresh_token` cookie, or without it `refreshToken` from the body. Refresh tokens are single use: the one sent stops working, and the new one goes to the cookie (with `X-Auth-Transport: body`, to the body). A refused token clears the cookie. Unless it sends `X-Auth-Transport: body` and no cookie, an `Origin` header must be in `CORS_ORIGINS`; server-side calls (Next.js SSR) send none.',
  })
  @ApiOkResponse({
    description: 'A new token pair',
    type: AuthTokensResponseDto,
    headers: REFRESH_COOKIE_SET,
  })
  @ApiErrorResponse(400, VALIDATION_FAILED)
  @ApiErrorResponse(
    401,
    `Invalid, expired, revoked or already used refresh token (the cookie is cleared), or ${MISSING_REFRESH_TOKEN_DESCRIPTION}`,
  )
  @ApiErrorResponse(403, ORIGIN_NOT_ALLOWED_DESCRIPTION)
  @ApiErrorResponse(429, tooManyRequests(10, 'minute'))
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UsesRefreshCookie('rotate')
  @Post('refresh')
  @HttpCode(200)
  refresh(
    @Body() body: RefreshTokenDto,
    @RefreshCookie() cookie: string | undefined,
  ): Promise<AuthTokensResponseDto> {
    return this.authService.refresh(cookie ?? body.refreshToken);
  }

  @ApiOperation({
    summary: 'Sign out: revoke a refresh token',
    description:
      'Revokes the `refresh_token` cookie, or without it `refreshToken` from the body, and clears the cookie. With the cookie, an `Origin` header must be in `CORS_ORIGINS`.',
  })
  @ApiNoContentResponse({
    description: 'Revoked (also answered for an unknown token)',
    headers: REFRESH_COOKIE_CLEARED,
  })
  @ApiErrorResponse(400, VALIDATION_FAILED)
  @ApiErrorResponse(401, MISSING_REFRESH_TOKEN_DESCRIPTION)
  @ApiErrorResponse(403, ORIGIN_NOT_ALLOWED_DESCRIPTION)
  @ApiErrorResponse(429, tooManyRequests(10, 'minute'))
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UsesRefreshCookie('revoke')
  @Post('sign-out')
  @HttpCode(204)
  signOut(
    @Body() body: RefreshTokenDto,
    @RefreshCookie() cookie: string | undefined,
  ) {
    return this.authService.signOut(cookie ?? body.refreshToken);
  }

  @ApiOperation({
    summary: 'Sign out on every device',
    description:
      "Bumps the user's token version and revokes every refresh token: all access tokens issued before stop working. Clears the `refresh_token` cookie.",
  })
  @ApiNoContentResponse({
    description: 'Signed out everywhere',
    headers: REFRESH_COOKIE_CLEARED,
  })
  @ApiErrorResponse(401, NO_TOKEN)
  @ApiErrorResponse(429, GLOBAL_LIMIT)
  @ApiBearerAuth()
  @UsesRefreshCookie('clear')
  @Post('sign-out-all')
  @HttpCode(204)
  signOutAll(@CurrentUser() authUser: AuthUser) {
    return this.authService.signOutEverywhere(authUser.id);
  }

  @ApiOperation({
    summary: 'The signed-in user, with roles and permissions',
    description:
      'With `X-Company-Id`, `roles` and `permissions` are those of that company; without it they are empty and only `platformPermissions` apply.',
  })
  @ApiOkResponse({
    description: 'The signed-in user',
    type: AuthUserResponseDto,
  })
  @ApiErrorResponse(400, 'Malformed X-Company-Id (`code: invalid_company_id`)')
  @ApiErrorResponse(401, NO_TOKEN)
  @ApiErrorResponse(
    403,
    'No active membership in that company, or no such company (`code: not_a_member`), or the company is deactivated (`code: company_inactive`)',
  )
  @ApiErrorResponse(429, GLOBAL_LIMIT)
  @ApiCompanyHeader({ required: false })
  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() user: AuthUser): AuthUserResponseDto {
    return this.authService.withAvatarUrl(user);
  }

  @ApiOperation({
    summary: 'Edit your own name and username',
    description:
      'Answers the profile as `GET /auth/me` does. Only the fields sent change; an empty body or unchanged values change nothing. A username is stored lowercased. Unknown fields (`email`, …) are 400: the email changes with `POST /auth/change-email`. Tokens keep working, and the personal company keeps its name.',
  })
  @ApiBody({ type: UpdateProfileDto, required: false })
  @ApiOkResponse({
    description: 'The signed-in user, updated',
    type: AuthUserResponseDto,
  })
  @ApiErrorResponse(400, VALIDATION_FAILED)
  @ApiErrorResponse(401, NO_TOKEN)
  @ApiErrorResponse(
    409,
    'The username is taken (`code: username_taken`); nothing changed',
  )
  @ApiErrorResponse(429, GLOBAL_LIMIT)
  @ApiBearerAuth()
  @Patch('me')
  updateProfile(
    @CurrentUser() user: AuthUser,
    @Body() body: UpdateProfileDto,
  ): Promise<AuthUserResponseDto> {
    return this.authService.updateProfile(user, body);
  }

  @ApiOperation({
    summary: 'Delete your own account',
    description:
      'Needs the current password. The account is kept for the record with its `name`, so whatever it created or sent still names it; its email and username are freed for new sign-ups, its avatar deleted, and every session ends: access and refresh tokens stop working and the `refresh_token` cookie is cleared. Its memberships and roles are deleted, and so are the pending invitations to its email (the ones it sent stay). A company where it is the only active member is deactivated, not deleted. Refused for an account a company invitation created, for the last active Admin of a company with other active members, and for the platform admin.',
  })
  @ApiNoContentResponse({
    description: 'Deleted',
    headers: REFRESH_COOKIE_CLEARED,
  })
  @ApiErrorResponse(400, VALIDATION_FAILED)
  @ApiErrorResponse(
    401,
    `${NO_TOKEN}, or the password is incorrect (\`code: invalid_password\`); nothing changed`,
  )
  @ApiErrorResponse(
    403,
    'A company invitation created the account, even if it is in other companies too (`code: account_bound`), or the platform admin (`code: platform_admin`); nothing changed',
  )
  @ApiErrorResponse(
    409,
    'The last active Admin of a company with other active members: appoint another Admin first (`code: last_admin`); nothing changed',
  )
  @ApiErrorResponse(429, tooManyRequests(5, 'minute'))
  @ApiBearerAuth()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UsesRefreshCookie('clear')
  @Delete('me')
  @HttpCode(204)
  deleteAccount(
    @CurrentUser() authUser: AuthUser,
    @Body() body: DeleteAccountDto,
  ): Promise<void> {
    return this.authService.deleteAccount(authUser, body.password);
  }

  @ApiOperation({
    summary: 'Upload or replace your avatar',
    description:
      'A `multipart/form-data` body with the image as the `avatar` field: JPEG, PNG or WebP (the type is detected from the bytes, not the name), up to 2 MiB. Answers the profile as `GET /auth/me` does, with `avatar` set to the image public URL; the previous image is deleted. Each upload gets a new URL, cached for good.',
  })
  @ApiOkResponse({
    description: 'The signed-in user, with the new avatar URL',
    type: AuthUserResponseDto,
  })
  @ApiErrorResponse(401, NO_TOKEN)
  @ApiErrorResponse(429, GLOBAL_LIMIT)
  @ApiBearerAuth()
  @UploadFile({
    field: AVATAR_FIELD,
    disk: PUBLIC_DISK,
    folder: AVATAR_FOLDER,
    contentTypes: AVATAR_TYPES,
    maxSize: MAX_AVATAR_SIZE,
  })
  @Put('me/avatar')
  replaceAvatar(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: StoredUpload,
  ): Promise<AuthUserResponseDto> {
    return this.authService.replaceAvatar(user, file.key);
  }

  @ApiOperation({
    summary: 'Remove your avatar',
    description:
      'Deletes the image and answers the profile as `GET /auth/me` does, with `avatar` empty. Without an avatar it changes nothing.',
  })
  @ApiOkResponse({
    description: 'The signed-in user, without avatar',
    type: AuthUserResponseDto,
  })
  @ApiErrorResponse(401, NO_TOKEN)
  @ApiErrorResponse(429, GLOBAL_LIMIT)
  @ApiBearerAuth()
  @Delete('me/avatar')
  removeAvatar(@CurrentUser() user: AuthUser): Promise<AuthUserResponseDto> {
    return this.authService.removeAvatar(user);
  }

  @ApiOperation({ summary: 'Verify the email with the token from its link' })
  @ApiNoContentResponse({ description: 'Email verified' })
  @ApiErrorResponse(
    400,
    'Invalid body, or invalid or expired verification link',
  )
  @ApiErrorResponse(429, tooManyRequests(10, 'minute'))
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('verify-email')
  @HttpCode(204)
  verifyEmail(@Body() body: TokenDto) {
    return this.authService.verifyEmail(body.token);
  }

  @ApiOperation({
    summary: 'Send the verification email again',
    description:
      '202 means accepted: the email is queued (nothing is sent when the email is already verified). 500 when it cannot be queued: retry later.',
  })
  @ApiAcceptedResponse({ description: 'Accepted, email queued' })
  @ApiErrorResponse(401, NO_TOKEN)
  @ApiErrorResponse(429, tooManyRequests(3, 'hour'))
  @ApiErrorResponse(500, EMAIL_NOT_QUEUED)
  @ApiBearerAuth()
  @Throttle({ default: { limit: 3, ttl: HOUR_IN_MS } })
  @Post('verify-email/resend')
  @HttpCode(202)
  resendVerification(@CurrentUser() user: AuthUser) {
    return this.authService.resendVerification(user);
  }

  @ApiOperation({
    summary: 'Request a password reset email',
    description:
      '202 means accepted, whether or not the email has an account, so it reveals nothing; for an account a reset email is queued.',
  })
  @ApiAcceptedResponse({ description: 'Accepted' })
  @ApiErrorResponse(400, VALIDATION_FAILED)
  @ApiErrorResponse(429, tooManyRequests(3, 'hour'))
  @Public()
  @Throttle({ default: { limit: 3, ttl: HOUR_IN_MS } })
  @Post('forgot-password')
  @HttpCode(202)
  forgotPassword(@Body() body: ForgotPasswordDto) {
    this.authService.forgotPassword(body.email);
  }

  @ApiOperation({
    summary: 'Set a new password with the token from the reset link',
    description:
      'Signs the user out everywhere: access and refresh tokens issued before stop working.',
  })
  @ApiNoContentResponse({ description: 'Password changed' })
  @ApiErrorResponse(400, 'Invalid body, or invalid or expired reset link')
  @ApiErrorResponse(429, tooManyRequests(10, 'minute'))
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('reset-password')
  @HttpCode(204)
  resetPassword(@Body() body: ResetPasswordDto) {
    return this.authService.resetPassword(body.token, body.password);
  }

  @ApiOperation({
    summary: 'Change the password',
    description:
      "Bumps the user's token version and revokes every refresh token: tokens issued before stop working; use the returned pair (the refresh token in the `refresh_token` cookie, or with `X-Auth-Transport: body` in the body). When it sets the cookie, an `Origin` header must be in `CORS_ORIGINS`.",
  })
  @ApiOkResponse({
    description: 'A new token pair',
    type: AuthTokensResponseDto,
    headers: REFRESH_COOKIE_SET,
  })
  @ApiErrorResponse(400, VALIDATION_FAILED)
  @ApiErrorResponse(401, NO_TOKEN)
  @ApiErrorResponse(
    403,
    `Current password is incorrect (\`code: invalid_current_password\`); or ${ORIGIN_NOT_ALLOWED_DESCRIPTION}`,
  )
  @ApiErrorResponse(429, tooManyRequests(5, 'minute'))
  @ApiBearerAuth()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UsesRefreshCookie('issue')
  @Post('change-password')
  @HttpCode(200)
  changePassword(
    @CurrentUser() authUser: AuthUser,
    @Body() body: ChangePasswordDto,
  ): Promise<AuthTokensResponseDto> {
    return this.authService.changePassword(
      authUser.id,
      body.currentPassword,
      body.newPassword,
    );
  }

  @ApiOperation({
    summary: 'Ask to change the email: a link goes to the new address',
    description:
      'Emails `APP_URL/change-email?token=...` (24 h, single use) to `newEmail`; a new request, a password change or sign-out-all cancels the pending one. An address that belongs to another account gets the same 202 and no email, so the answer reveals no account. 500 when the email cannot be queued: retry later.',
  })
  @ApiAcceptedResponse({ description: 'Accepted' })
  @ApiErrorResponse(
    400,
    'Invalid body, or `newEmail` is the current email (`code: same_email`)',
  )
  @ApiErrorResponse(401, NO_TOKEN)
  @ApiErrorResponse(
    403,
    'Current password is incorrect (`code: invalid_current_password`)',
  )
  @ApiErrorResponse(429, tooManyRequests(3, 'hour'))
  @ApiErrorResponse(500, EMAIL_NOT_QUEUED)
  @ApiBearerAuth()
  @Throttle({ default: { limit: 3, ttl: HOUR_IN_MS } })
  @Post('change-email')
  @HttpCode(202)
  async changeEmail(
    @CurrentUser() user: AuthUser,
    @Body() body: ChangeEmailDto,
  ): Promise<void> {
    await this.authService.requestEmailChange(
      user,
      body.newEmail,
      body.currentPassword,
    );
  }

  @ApiOperation({
    summary: 'Confirm the new email with the token from its link',
    description:
      'Signed in as the account that asked: the link alone grants no session. Sets the email and marks it verified, emails a notice (no link) to the old address, bumps the token version and revokes every refresh token: every session ends but this one, which continues with the returned pair (the refresh token in the `refresh_token` cookie, or with `X-Auth-Transport: body` in the body). When it sets the cookie, an `Origin` header must be in `CORS_ORIGINS`.',
  })
  @ApiOkResponse({
    description: 'A new token pair',
    type: AuthTokensResponseDto,
    headers: REFRESH_COOKIE_SET,
  })
  @ApiErrorResponse(
    400,
    'Invalid body, or an unknown, used, expired or replaced link, or one of another account (`code: invalid_email_change`)',
  )
  @ApiErrorResponse(401, NO_TOKEN)
  @ApiErrorResponse(403, ORIGIN_NOT_ALLOWED_DESCRIPTION)
  @ApiErrorResponse(
    409,
    'The address was registered since the request (`code: email_taken`); nothing changed',
  )
  @ApiErrorResponse(429, tooManyRequests(10, 'minute'))
  @ApiBearerAuth()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UsesRefreshCookie('issue')
  @Post('change-email/confirm')
  @HttpCode(200)
  confirmEmailChange(
    @CurrentUser() authUser: AuthUser,
    @Body() body: TokenDto,
  ): Promise<AuthTokensResponseDto> {
    return this.authService.confirmEmailChange(authUser, body.token);
  }
}
