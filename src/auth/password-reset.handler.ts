import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  PasswordResetHandler,
  type PasswordResetLink,
} from '@nestjs/authentication';
import { Mailer } from '@nestjs/mail';
import { ResetPasswordMail } from '#/auth/mails/reset-password.mail';
import { UserRepository } from '#/user/user.repository';

@Injectable()
export class UserPasswordResetHandler extends PasswordResetHandler {
  constructor(
    private readonly users: UserRepository,
    private readonly mailer: Mailer,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerHandler('passwordReset', this);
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

  async send({ email, url }: PasswordResetLink) {
    await this.mailer.send(ResetPasswordMail, { to: email, data: { url } });
  }

  async updatePassword(userId: string, passwordHash: string) {
    await this.users.updatePassword(userId, passwordHash);
  }
}
