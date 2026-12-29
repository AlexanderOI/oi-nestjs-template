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
import { InjectDisk, StorageDisk } from '@nestjs/storage';
import {
  EmailVerificationService,
  PasswordHasher,
  PasswordResetService,
  TokenService,
} from '@nestjs/authentication';
import type { Database } from '#/database';
import {
  AuditAction,
  type OWN_ACCOUNT_ACTIONS,
} from '#/modules/audit/audit-actions';
import { AuditService } from '#/modules/audit/audit.service';
import type { SignInDto } from '#/modules/auth/dto/sign-in.dto';
import type { AuthUser } from '#/modules/authorization/auth-user';
import type { SignUpDto } from '#/modules/auth/dto/sign-up.dto';
import type { UpdateProfileDto } from '#/modules/auth/dto/update-profile.dto';
import { ChangeEmailMail } from '#/modules/auth/mails/change-email.mail';
import { EmailChangedMail } from '#/modules/auth/mails/email-changed.mail';
import { linkMailJobId } from '#/modules/auth/mails/mail-job-id';
import { DrizzleEmailTokenStore } from '#/modules/auth/stores/drizzle-email-token.store';
import { profileSnapshot } from '#/modules/auth/utils/snapshot';
import type { EnvironmentVariables } from '#/platform/config/env.validation';
import { MailQueue } from '#/platform/mail/mail.queue';
import { MailTemplates } from '#/platform/mail/mail.templates';
import { discardOnError } from '#/platform/storage/discard-on-error';
import { PUBLIC_DISK } from '#/platform/storage/storage.config';
import { MembershipsChangedError } from '#/modules/company/company.errors';
import { CompanyService } from '#/modules/company/company.service';
import { InvitationService } from '#/modules/invitation/invitation.service';
import {
  DuplicateUserError,
  UsernameTakenError,
} from '#/modules/user/user.errors';
import { UserRepository } from '#/modules/user/user.repository';

export const CHANGE_EMAIL_TEMPLATE = 'change-email';
export const EMAIL_CHANGED_TEMPLATE = 'email-changed';
const EMAIL_CHANGE_TTL_MS = 24 * 60 * 60_000;
const LINK_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const DELETE_ATTEMPTS = 3;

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

const MISSING_REFRESH_TOKEN = {
  statusCode: 401,
  error: 'Unauthorized',
  message: 'No refresh token: send the refresh_token cookie or refreshToken',
  code: 'missing_refresh_token',
};

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('base64url');

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly changeEmailUrl: string;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly userRepository: UserRepository,
    private readonly companyService: CompanyService,
    private readonly invitationService: InvitationService,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokenService: TokenService,
    private readonly emailVerificationService: EmailVerificationService,
    private readonly passwordResetService: PasswordResetService,
    private readonly configService: ConfigService<EnvironmentVariables, true>,
    private readonly emailTokens: DrizzleEmailTokenStore,
    private readonly mails: MailQueue,
    @InjectDisk(PUBLIC_DISK) private readonly publicFiles: StorageDisk,
    templates: MailTemplates,
    private readonly auditService: AuditService,
  ) {
    templates.register(CHANGE_EMAIL_TEMPLATE, ChangeEmailMail);
    templates.register(EMAIL_CHANGED_TEMPLATE, EmailChangedMail);
    const appUrl = this.configService.get('APP_URL', { infer: true }).replace(/\/$/, '');
    this.changeEmailUrl = `${appUrl}/change-email`;
  }

  // The user and their personal company commit together.
  async signUp({ email, name, password, username }: SignUpDto) {
    if (!this.configService.get('SIGNUP_ENABLED', { infer: true })) {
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
        const user = await this.userRepository.create(
          { email, name, password: passwordHash, username },
          tx,
        );

        await this.companyService.createPersonal(user, tx);
        return user;
      })
      .catch((error: unknown) => {
        if (error instanceof DuplicateUserError) {
          throw new ConflictException(error.message);
        }
        throw error;
      });

    await this.emailVerificationService.send(user).catch((error: unknown) => {
      this.logger.error('Could not queue the verification email', error);
    });

    return this.withAvatarUrl(user);
  }

  async signIn({ email, password }: SignInDto) {
    const found = await this.userRepository.findCredentials(email);
    const valid = await this.passwordHasher.verify(password, found?.password);

    if (!valid || !found) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (
      !found.user.verified &&
      this.configService.get('REQUIRE_EMAIL_VERIFICATION', { infer: true })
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

  refresh(refreshToken: string | undefined) {
    if (!refreshToken) throw new UnauthorizedException(MISSING_REFRESH_TOKEN);

    return this.tokenService.refresh(refreshToken);
  }

  async signOut(refreshToken: string | undefined) {
    if (!refreshToken) throw new UnauthorizedException(MISSING_REFRESH_TOKEN);

    await this.tokenService.revoke(refreshToken);
  }

  // A pending email change dies with the sessions, as after a password change.
  async signOutEverywhere(userId: string) {
    await this.userRepository.bumpTokenVersion(userId);
    await this.tokenService.revokeAll(userId);
    await this.emailTokens.deleteUserEmailTokens(userId, 'email-change');
  }

  async verifyEmail(token: string) {
    const verified = await this.emailVerificationService.verify(token);

    if (!verified) {
      throw new BadRequestException('Invalid or expired verification link');
    }
  }

  // A queueing failure answers 500 so the user retries; the timed-out job may
  // still be added once Redis is back. SMTP failures are retried by the job.
  async resendVerification(user: AuthUser) {
    if (user.verified) return;
    await this.emailVerificationService.send(user);
  }

  forgotPassword(email: string) {
    this.passwordResetService.request(email);
  }

  async resetPassword(token: string, password: string) {
    const result = await this.passwordResetService.reset(token, password);

    if (!result) {
      throw new BadRequestException('Invalid or expired reset link');
    }
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ) {
    const stored = await this.userRepository.findPassword(userId);
    const valid = await this.passwordHasher.verify(currentPassword, stored);

    if (!valid) {
      throw new ForbiddenException(INVALID_CURRENT_PASSWORD);
    }

    const passwordHash = await this.passwordHasher.hash(newPassword);
    const tokenVersion = await this.userRepository.updatePassword(userId, passwordHash);
    this.recordOwn(AuditAction.CHANGE_PASSWORD, userId);

    await this.tokenService.revokeAll(userId);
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
    const stored = await this.userRepository.findPassword(user.id);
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
    const saved = await this.db.transaction(async (tx) => {
      await this.userRepository.lockForUpdate(user.id, tx);
      await this.emailTokens.deleteUserEmailTokens(user.id, 'email-change', tx);

      if (await this.userRepository.findIdByEmail(newEmail, tx)) return false;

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

        const result = await this.userRepository.changeEmail(user.id, record.email, tx);
        if (!result) throw new BadRequestException(INVALID_EMAIL_CHANGE);

        await this.invitationService.dropInvitedMemberships(user.id, tx);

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

    this.recordOwn(AuditAction.CHANGE_EMAIL, user.id, {
      before: { email: changed.previousEmail },
      after: { email: changed.email },
    });

    await this.tokenService.revokeAll(user.id);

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

  // Soft delete in one transaction (softDeleteAccount()): the name stays for
  // whatever names the account. Sessions end and the avatar file goes only
  // after the commit.
  async deleteAccount(authUser: AuthUser, password: string) {
    const stored = await this.userRepository.findPassword(authUser.id);
    const valid = await this.passwordHasher.verify(password, stored);

    if (!valid) {
      throw new UnauthorizedException({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Password is incorrect',
        code: 'invalid_password',
      });
    }

    if (authUser.isPlatformAdmin) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        message: 'The platform admin cannot delete their account',
        code: 'platform_admin',
      });
    }

    const { avatar } = await this.softDeleteAccount(authUser);
    this.recordOwn(AuditAction.DELETE_ACCOUNT, authUser.id, {
      before: { name: authUser.name },
    });

    await this.tokenService.revokeAll(authUser.id);
    await this.deleteAvatarFile(avatar);
  }

  async updateProfile(
    user: AuthUser,
    { name, username }: UpdateProfileDto = {},
  ): Promise<AuthUser> {
    const changes = {
      ...(name !== undefined && name !== user.name && { name }),
      ...(username !== undefined && username !== user.username && { username }),
    };

    if (Object.keys(changes).length === 0) return this.withAvatarUrl(user);

    const updated = await this.userRepository
      .updateProfile(user.id, changes)
      .catch((error: unknown) => {
        if (error instanceof UsernameTakenError) {
          throw new ConflictException({
            statusCode: 409,
            error: 'Conflict',
            message: error.message,
            code: 'username_taken',
          });
        }
        throw error;
      });

    const profile = { ...user, ...updated };
    this.recordOwn(AuditAction.UPDATE_PROFILE, user.id, {
      before: profileSnapshot(user),
      after: profileSnapshot(profile),
    });

    return this.withAvatarUrl(profile);
  }

  withAvatarUrl<T extends { avatar: string }>(user: T): T {
    return {
      ...user,
      avatar: user.avatar && this.publicFiles.url(user.avatar),
    };
  }

  async replaceAvatar(user: AuthUser, key: string): Promise<AuthUser> {
    const { user: updated, previous } = await discardOnError(
      this.publicFiles,
      key,
      () => this.userRepository.replaceAvatar(user.id, key),
    );

    this.recordOwn(AuditAction.UPDATE_AVATAR, user.id, {
      before: previous ? { avatar: previous } : null,
      after: { avatar: key },
    });

    await this.deleteAvatarFile(previous);

    return this.withAvatarUrl({ ...user, ...updated });
  }

  async removeAvatar(user: AuthUser): Promise<AuthUser> {
    const { user: updated, previous } = await this.userRepository.replaceAvatar(
      user.id,
      '',
    );

    if (previous) {
      this.recordOwn(AuditAction.DELETE_AVATAR, user.id, {
        before: { avatar: previous },
      });
    }

    await this.deleteAvatarFile(previous);

    return this.withAvatarUrl({ ...user, ...updated });
  }

  // Companies first, then the user row: the direction inviting takes. A
  // membership added in a company not locked yet restarts the transaction,
  // which then locks that company too.
  private async softDeleteAccount(authUser: AuthUser) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.db.transaction(async (tx) => {
          const locked = await this.companyService.lockAccountCompanies(authUser.id, tx);
          await this.userRepository.lockForUpdate(authUser.id, tx);
          await this.companyService.releaseAccount(authUser.id, locked, tx);
          await this.invitationService.dropPendingTo(authUser.email, tx);
          await this.emailTokens.deleteAllUserEmailTokens(authUser.id, tx);
          await this.auditService.forgetEmails(authUser, tx);

          return this.userRepository.softDelete(authUser.id, tx);
        });
      } catch (error) {
        if (!(error instanceof MembershipsChangedError) || attempt === DELETE_ATTEMPTS) {
          throw error;
        }
      }
    }
  }

  private async deleteAvatarFile(key: string) {
    if (!key) return;

    await this.publicFiles.delete(key).catch((error: unknown) => {
      this.logger.error('Could not delete the previous avatar', error);
    });
  }

  // Own-account actions belong to no company, so no company sees them.
  private recordOwn(
    action: (typeof OWN_ACCOUNT_ACTIONS)[number],
    userId: string,
    data: { before?: unknown; after?: unknown } = {},
  ) {
    this.auditService.record({
      action,
      userId,
      companyId: null,
      entityId: userId,
      ...data,
    });
  }

  private issue(userId: string, tokenVersion: number) {
    return this.tokenService.issue(userId, {
      method: 'password',
      claims: { ver: tokenVersion },
    });
  }
}
