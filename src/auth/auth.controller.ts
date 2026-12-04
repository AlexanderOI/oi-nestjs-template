import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from '#/auth/auth.service';
import { SignInDto } from '#/auth/dto/sign-in.dto';
import { SignUpDto } from '#/auth/dto/sign-up.dto';
import type { User } from '#/database/schema';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  // Per IP (no user yet): stops mass account creation.
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60 * 60_000 } })
  @Post('sign-up')
  signUp(@Body() body: SignUpDto) {
    return this.auth.signUp(body);
  }

  // Per IP: slows down password guessing.
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('sign-in')
  @HttpCode(200)
  signIn(@Body() body: SignInDto) {
    return this.auth.signIn(body);
  }

  @Get('me')
  me(@CurrentUser() user: User) {
    return user;
  }
}
