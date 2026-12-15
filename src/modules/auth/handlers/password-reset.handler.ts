import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  PasswordResetHandler,
  type PasswordResetLink,
} from '@nestjs/authentication';
import { linkMailJobId } from '#/modules/auth/mails/mail-job-id';
import { ResetPasswordMail } from '#/modules/auth/mails/reset-password.mail';
import { MailQueue } from '#/platform/mail/mail.queue';
import { MailTemplates } from '#/platform/mail/mail.templates';
import { UserRepository } from '#/modules/user/user.repository';

export const RESET_PASSWORD_TEMPLATE = 'reset-password';

@Injectable()
export class UserPasswordResetHandler extends PasswordResetHandler {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly mails: MailQueue,
    registry: AuthenticationRegistry,
    templates: MailTemplates,
  ) {
    super();
    registry.registerHandler('passwordReset', this);
    templates.register(RESET_PASSWORD_TEMPLATE, ResetPasswordMail);
  }

  async findUser(email: string) {
    const found = await this.userRepository.findCredentials(email);
    return found
      ? {
          id: found.user.id,
          email: found.user.email,
          passwordHash: found.password,
        }
      : null;
  }

  // Runs after forgot-password answered; PasswordResetService logs a failure.
  async send({ email, url }: PasswordResetLink) {
    await this.mails.send(
      ResetPasswordMail,
      { to: email, data: { url } },
      { jobId: linkMailJobId(RESET_PASSWORD_TEMPLATE, url) },
    );
  }

  async updatePassword(userId: string, passwordHash: string) {
    await this.userRepository.updatePassword(userId, passwordHash);
  }
}
