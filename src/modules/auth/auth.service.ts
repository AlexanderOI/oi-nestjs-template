import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  EmailVerificationService,
  PasswordHasher,
  PasswordResetService,
  TokenService,
} from '@nestjs/authentication';
import type { Database } from '#/database';
import type { SignInDto } from '#/modules/auth/dto/sign-in.dto';
import type { AuthUser } from '#/modules/authorization/auth-user';
import type { SignUpDto } from '#/modules/auth/dto/sign-up.dto';
import type { EnvironmentVariables } from '#/platform/config/env.validation';
import { CompanyService } from '#/modules/company/company.service';
import { DuplicateUserError } from '#/modules/user/user.errors';
import { UserRepository } from '#/modules/user/user.repository';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly users: UserRepository,
    private readonly companies: CompanyService,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokens: TokenService,
    private readonly emailVerification: EmailVerificationService,
    private readonly passwordReset: PasswordResetService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  // The user and their personal company (companies S5) commit together.
  async signUp({ email, name, password, username }: SignUpDto) {
    if (!this.config.get('SIGNUP_ENABLED', { infer: true })) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        message: 'Sign-up is disabled',
        code: 'signup_disabled',
      });
    }
    const passwordHash = await this.passwordHasher.hash(password);
    const user = await this.db
      .transaction(async (tx) => {
        const user = await this.users.create(
          { email, name, password: passwordHash, username },
          tx,
        );
        await this.companies.createPersonal(user, tx);
        return user;
      })
      .catch((error: unknown) => {
        if (error instanceof DuplicateUserError) {
          throw new ConflictException(error.message);
        }
        throw error;
      });
    // Only queueing can fail here (Redis down, bounded by ENQUEUE_TIMEOUT_MS).
    // The account exists either way, and the user can ask for another link.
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

  // A queueing failure answers 500 so the user retries; the timed-out job may
  // still be added once Redis is back. SMTP failures are retried by the job.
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
