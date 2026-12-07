import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  EmailVerificationHandler,
  type EmailVerificationLink,
} from '@nestjs/authentication';
import { linkMailJobId } from '#/auth/mails/mail-job-id';
import { VerifyEmailMail } from '#/auth/mails/verify-email.mail';
import type { User } from '#/database/schema';
import { MailQueue } from '#/mail/mail.queue';
import { MailTemplates } from '#/mail/mail-templates';
import { UserRepository } from '#/user/user.repository';

export const VERIFY_EMAIL_TEMPLATE = 'verify-email';

@Injectable()
export class UserEmailVerificationHandler extends EmailVerificationHandler {
  constructor(
    private readonly users: UserRepository,
    private readonly mails: MailQueue,
    registry: AuthenticationRegistry,
    templates: MailTemplates,
  ) {
    super();
    registry.registerHandler('emailVerification', this);
    templates.register(VERIFY_EMAIL_TEMPLATE, VerifyEmailMail);
  }

  /** Queues the email: a worker sends it, with retries. */
  async send({ email, url }: EmailVerificationLink) {
    await this.mails.send(
      VerifyEmailMail,
      { to: email, data: { url } },
      { jobId: linkMailJobId(VERIFY_EMAIL_TEMPLATE, url) },
    );
  }

  markVerified(userId: string, email: string) {
    return this.users.markVerified(userId, email);
  }

  isVerified(user: unknown) {
    return (user as User | null)?.verified === true;
  }
}
