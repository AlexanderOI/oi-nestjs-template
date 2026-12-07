import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  EmailVerificationService,
  PasswordHasher,
  PasswordResetService,
  TokenService,
} from '@nestjs/authentication';
import type { SignInDto } from '#/auth/dto/sign-in.dto';
import type { AuthUser } from '#/authorization/auth-user';
import type { SignUpDto } from '#/auth/dto/sign-up.dto';
import type { EnvironmentVariables } from '#/config/env.validation';
import { DuplicateUserError } from '#/user/user.errors';
import { UserRepository } from '#/user/user.repository';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly users: UserRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokens: TokenService,
    private readonly emailVerification: EmailVerificationService,
    private readonly passwordReset: PasswordResetService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  async signUp({ email, name, password, username }: SignUpDto) {
    const passwordHash = await this.passwordHasher.hash(password);
    const user = await this.users
      .create({ email, name, password: passwordHash, username })
      .catch((error: unknown) => {
        if (error instanceof DuplicateUserError) {
          throw new ConflictException(error.message);
        }
        throw error;
      });
    // Sending is queued (and retried by a worker). Only queueing can fail
    // here: Redis did not take the job within ENQUEUE_TIMEOUT_MS (Redis down
    // makes BullMQ wait forever, so MailQueue bounds it). The account exists
    // either way, and the user can ask for another link.
    await this.emailVerification.send(user).catch((error: unknown) => {
      this.logger.error('Could not queue the verification email', error);
    });
    return user;
  }

  async signIn({ email, password }: SignInDto) {
    const found = await this.users.findCredentials(email);
    const valid = await this.passwordHasher.verify(password, found?.password);
    if (!valid || !found) {
      throw new UnauthorizedException('Invalid email or password');
    }
    if (
      !found.user.verified &&
      this.config.get('REQUIRE_EMAIL_VERIFICATION', { infer: true })
    ) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        message: 'Verify your email before signing in',
        code: 'email_not_verified',
      });
    }
    return this.issue(found.user.id, found.tokenVersion);
  }

  refresh(refreshToken: string) {
    return this.tokens.refresh(refreshToken);
  }

  async signOut(refreshToken: string) {
    await this.tokens.revoke(refreshToken);
  }

  async signOutEverywhere(userId: string) {
    await this.users.bumpTokenVersion(userId);
    await this.tokens.revokeAll(userId);
  }

  async verifyEmail(token: string) {
    const verified = await this.emailVerification.verify(token);
    if (!verified) {
      throw new BadRequestException('Invalid or expired verification link');
    }
  }

  // A queueing failure (Redis did not take the job within ENQUEUE_TIMEOUT_MS)
  // answers 500: the user must try again. The timed-out job may still be
  // added once Redis is back, so that email can arrive as well.
  // A failing SMTP no longer answers 500: the job retries.
  async resendVerification(user: AuthUser) {
    if (user.verified) return;
    await this.emailVerification.send(user);
  }

  forgotPassword(email: string) {
    this.passwordReset.request(email);
  }

  async resetPassword(token: string, password: string) {
    const result = await this.passwordReset.reset(token, password);
    if (!result) {
      throw new BadRequestException('Invalid or expired reset link');
    }
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ) {
    const stored = await this.users.findPassword(userId);
    const valid = await this.passwordHasher.verify(currentPassword, stored);
    if (!valid) {
      throw new ForbiddenException('Current password is incorrect');
    }
    const passwordHash = await this.passwordHasher.hash(newPassword);
    const tokenVersion = await this.users.updatePassword(userId, passwordHash);
    await this.tokens.revokeAll(userId);
    return this.issue(userId, tokenVersion);
  }

  private issue(userId: string, tokenVersion: number) {
    return this.tokens.issue(userId, {
      method: 'password',
      claims: { ver: tokenVersion },
    });
  }
}
