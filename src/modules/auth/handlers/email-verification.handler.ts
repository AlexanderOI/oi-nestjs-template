import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  EmailVerificationHandler,
  type EmailVerificationLink,
} from '@nestjs/authentication';
import { linkMailJobId } from '#/modules/auth/mails/mail-job-id';
import { VerifyEmailMail } from '#/modules/auth/mails/verify-email.mail';
import type { User } from '#/modules/user/user.schema';
import { MailQueue } from '#/platform/mail/mail.queue';
import { MailTemplates } from '#/platform/mail/mail.templates';
import { UserRepository } from '#/modules/user/user.repository';

export const VERIFY_EMAIL_TEMPLATE = 'verify-email';

@Injectable()
export class UserEmailVerificationHandler extends EmailVerificationHandler {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly mails: MailQueue,
    registry: AuthenticationRegistry,
    templates: MailTemplates,
  ) {
    super();
    registry.registerHandler('emailVerification', this);
    templates.register(VERIFY_EMAIL_TEMPLATE, VerifyEmailMail);
  }

  async send({ email, url }: EmailVerificationLink) {
    await this.mails.send(
      VerifyEmailMail,
      { to: email, data: { url } },
      { jobId: linkMailJobId(VERIFY_EMAIL_TEMPLATE, url) },
    );
  }

  markVerified(userId: string, email: string) {
    return this.userRepository.markVerified(userId, email);
  }

  isVerified(user: unknown) {
    return (user as User | null)?.verified === true;
  }
}
