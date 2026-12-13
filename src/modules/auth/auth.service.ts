import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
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
import { ChangeEmailMail } from '#/modules/auth/mails/change-email.mail';
import { EmailChangedMail } from '#/modules/auth/mails/email-changed.mail';
import { linkMailJobId } from '#/modules/auth/mails/mail-job-id';
import { DrizzleEmailTokenStore } from '#/modules/auth/stores/drizzle-email-token.store';
import type { EnvironmentVariables } from '#/platform/config/env.validation';
import { MailQueue } from '#/platform/mail/mail.queue';
import { MailTemplates } from '#/platform/mail/mail-templates';
import { CompanyService } from '#/modules/company/company.service';
import { InvitationService } from '#/modules/invitation/invitation.service';
import { DuplicateUserError } from '#/modules/user/user.errors';
import { UserRepository } from '#/modules/user/user.repository';

export const CHANGE_EMAIL_TEMPLATE = 'change-email';
export const EMAIL_CHANGED_TEMPLATE = 'email-changed';
const EMAIL_CHANGE_TTL_MS = 24 * 60 * 60_000;
// What @nestjs/authentication's email links use: 32 random bytes, base64url.
const LINK_TOKEN = /^[A-Za-z0-9_-]{43}$/;

const INVALID_CURRENT_PASSWORD = {
  statusCode: 403,
  error: 'Forbidden',
  message: 'Current password is incorrect',
  code: 'invalid_current_password',
};
const INVALID_EMAIL_CHANGE = {
  statusCode: 400,
  error: 'Bad Request',
  message: 'Invalid or expired email change link',
  code: 'invalid_email_change',
};

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('base64url');

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly changeEmailUrl: string;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly users: UserRepository,
    private readonly companies: CompanyService,
    private readonly invitations: InvitationService,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokens: TokenService,
    private readonly emailVerification: EmailVerificationService,
    private readonly passwordReset: PasswordResetService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly emailTokens: DrizzleEmailTokenStore,
    private readonly mails: MailQueue,
    templates: MailTemplates,
  ) {
    templates.register(CHANGE_EMAIL_TEMPLATE, ChangeEmailMail);
    templates.register(EMAIL_CHANGED_TEMPLATE, EmailChangedMail);
    const appUrl = config.get('APP_URL', { infer: true }).replace(/\/$/, '');
    this.changeEmailUrl = `${appUrl}/change-email`;
  }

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

  // A pending email change dies with the sessions, as after a password change.
  async signOutEverywhere(userId: string) {
    await this.users.bumpTokenVersion(userId);
    await this.tokens.revokeAll(userId);
    await this.emailTokens.deleteUserEmailTokens(userId, 'email-change');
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
      throw new ForbiddenException(INVALID_CURRENT_PASSWORD);
    }
    const passwordHash = await this.passwordHasher.hash(newPassword);
    const tokenVersion = await this.users.updatePassword(userId, passwordHash);
    await this.tokens.revokeAll(userId);
    await this.emailTokens.deleteUserEmailTokens(userId, 'email-change');
    return this.issue(userId, tokenVersion);
  }

  // A new request replaces the pending one. An address of another account gets
  // the same answer and no email, so the route reveals no account; confirm
  // checks it again. A queueing failure answers 500 so the user retries.
  async requestEmailChange(
    user: AuthUser,
    newEmail: string,
    currentPassword: string,
  ) {
    const stored = await this.users.findPassword(user.id);
    const valid = await this.passwordHasher.verify(currentPassword, stored);
    if (!valid) {
      throw new ForbiddenException(INVALID_CURRENT_PASSWORD);
    }
    if (newEmail === user.email.toLowerCase()) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'The new email is your current email',
        code: 'same_email',
      });
    }
    const token = randomBytes(32).toString('base64url');
    // Locked like confirm: concurrent requests leave exactly one pending link.
    const saved = await this.db.transaction(async (tx) => {
      await this.users.lockForUpdate(user.id, tx);
      await this.emailTokens.deleteUserEmailTokens(user.id, 'email-change', tx);
      if (await this.users.findIdByEmail(newEmail, tx)) return false;
      const now = Date.now();
      await this.emailTokens.saveEmailToken(
        {
          id: hashToken(token),
          purpose: 'email-change',
          userId: user.id,
          email: newEmail,
          createdAt: new Date(now),
          expiresAt: new Date(now + EMAIL_CHANGE_TTL_MS),
        },
        tx,
      );
      return true;
    });
    if (!saved) return;

    const url = `${this.changeEmailUrl}?token=${token}`;
    await this.mails.send(
      ChangeEmailMail,
      { to: newEmail, data: { url } },
      { jobId: linkMailJobId(CHANGE_EMAIL_TEMPLATE, url) },
    );
  }

  // Only the account that asked may confirm, signed in: the link alone never
  // yields a session. Every failure rolls back, so the token is spent only by
  // a confirmed change; one whose address was taken meanwhile (409) works
  // again if it frees up before it expires.
  async confirmEmailChange(user: AuthUser, token: string) {
    if (!LINK_TOKEN.test(token)) {
      throw new BadRequestException(INVALID_EMAIL_CHANGE);
    }
    const changed = await this.db
      .transaction(async (tx) => {
        const record = await this.emailTokens.consumeEmailToken(
          hashToken(token),
          'email-change',
          tx,
        );
        if (
          !record ||
          record.userId !== user.id ||
          record.expiresAt.getTime() <= Date.now()
        ) {
          throw new BadRequestException(INVALID_EMAIL_CHANGE);
        }
        const result = await this.users.changeEmail(user.id, record.email, tx);
        if (!result) throw new BadRequestException(INVALID_EMAIL_CHANGE);
        // Invited memberships were addressed to the old email: drop them so no
        // company sees the new address; their invitations stay pending.
        await this.invitations.dropInvitedMemberships(user.id, tx);
        return { ...result, email: record.email };
      })
      .catch((error: unknown) => {
        if (error instanceof DuplicateUserError) {
          throw new ConflictException({
            statusCode: 409,
            error: 'Conflict',
            message: 'This email is already registered',
            code: 'email_taken',
          });
        }
        throw error;
      });

    await this.tokens.revokeAll(user.id);
    // The change stands either way; the notice is only logged when it fails.
    await this.mails
      .send(
        EmailChangedMail,
        { to: changed.previousEmail, data: { newEmail: changed.email } },
        {
          jobId: linkMailJobId(
            EMAIL_CHANGED_TEMPLATE,
            `${user.id}-${changed.tokenVersion}`,
          ),
        },
      )
      .catch((error: unknown) => {
        this.logger.error('Could not queue the email changed notice', error);
      });
    return this.issue(user.id, changed.tokenVersion);
  }

  private issue(userId: string, tokenVersion: number) {
    return this.tokens.issue(userId, {
      method: 'password',
      claims: { ver: tokenVersion },
    });
  }
}
