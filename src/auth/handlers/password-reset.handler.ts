import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  PasswordResetHandler,
  type PasswordResetLink,
} from '@nestjs/authentication';
import { linkMailJobId } from '#/auth/mails/mail-job-id';
import { ResetPasswordMail } from '#/auth/mails/reset-password.mail';
import { MailQueue } from '#/mail/mail.queue';
import { MailTemplates } from '#/mail/mail-templates';
import { UserRepository } from '#/user/user.repository';

export const RESET_PASSWORD_TEMPLATE = 'reset-password';

@Injectable()
export class UserPasswordResetHandler extends PasswordResetHandler {
  constructor(
    private readonly users: UserRepository,
    private readonly mails: MailQueue,
    registry: AuthenticationRegistry,
    templates: MailTemplates,
  ) {
    super();
    registry.registerHandler('passwordReset', this);
    templates.register(RESET_PASSWORD_TEMPLATE, ResetPasswordMail);
  }

  async findUser(email: string) {
    const found = await this.users.findCredentials(email);
    return found
      ? {
          id: found.user.id,
          email: found.user.email,
          passwordHash: found.password,
        }
      : null;
  }

  /**
   * Queues the email: a worker sends it, with retries. Runs after
   * forgot-password answered (PasswordResetService), which logs a failure.
   */
  async send({ email, url }: PasswordResetLink) {
    await this.mails.send(
      ResetPasswordMail,
      { to: email, data: { url } },
      { jobId: linkMailJobId(RESET_PASSWORD_TEMPLATE, url) },
    );
  }

  async updatePassword(userId: string, passwordHash: string) {
    await this.users.updatePassword(userId, passwordHash);
  }
}
