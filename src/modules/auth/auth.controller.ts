import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from '#/modules/auth/auth.service';
import { ChangePasswordDto } from '#/modules/auth/dto/change-password.dto';
import { ForgotPasswordDto } from '#/modules/auth/dto/forgot-password.dto';
import { RefreshTokenDto } from '#/modules/auth/dto/refresh-token.dto';
import { ResetPasswordDto } from '#/modules/auth/dto/reset-password.dto';
import { SignInDto } from '#/modules/auth/dto/sign-in.dto';
import { SignUpDto } from '#/modules/auth/dto/sign-up.dto';
import { TokenDto } from '#/modules/auth/dto/token.dto';
import type { AuthUser } from '#/modules/authorization/auth-user';

const HOUR = 60 * 60_000;

@Can.Anyone()
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: HOUR } })
  @Post('sign-up')
  signUp(@Body() body: SignUpDto) {
    return this.auth.signUp(body);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('sign-in')
  @HttpCode(200)
  signIn(@Body() body: SignInDto) {
    return this.auth.signIn(body);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  refresh(@Body() body: RefreshTokenDto) {
    return this.auth.refresh(body.refreshToken);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('sign-out')
  @HttpCode(204)
  signOut(@Body() body: RefreshTokenDto) {
    return this.auth.signOut(body.refreshToken);
  }

  @Post('sign-out-all')
  @HttpCode(204)
  signOutAll(@CurrentUser() user: AuthUser) {
    return this.auth.signOutEverywhere(user.id);
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return user;
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('verify-email')
  @HttpCode(204)
  verifyEmail(@Body() body: TokenDto) {
    return this.auth.verifyEmail(body.token);
  }

  @Throttle({ default: { limit: 3, ttl: HOUR } })
  @Post('verify-email/resend')
  @HttpCode(202)
  resendVerification(@CurrentUser() user: AuthUser) {
    return this.auth.resendVerification(user);
  }

  @Public()
  @Throttle({ default: { limit: 3, ttl: HOUR } })
  @Post('forgot-password')
  @HttpCode(202)
  forgotPassword(@Body() body: ForgotPasswordDto) {
    this.auth.forgotPassword(body.email);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('reset-password')
  @HttpCode(204)
  resetPassword(@Body() body: ResetPasswordDto) {
    return this.auth.resetPassword(body.token, body.password);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('change-password')
  @HttpCode(200)
  changePassword(
    @CurrentUser() user: AuthUser,
    @Body() body: ChangePasswordDto,
  ) {
    return this.auth.changePassword(
      user.id,
      body.currentPassword,
      body.newPassword,
    );
  }
}
