import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  EmailVerificationHandler,
  type EmailVerificationLink,
} from '@nestjs/authentication';
import { Mailer } from '@nestjs/mail';
import { VerifyEmailMail } from '#/auth/mails/verify-email.mail';
import type { User } from '#/database/schema';
import { UserRepository } from '#/user/user.repository';

@Injectable()
export class UserEmailVerificationHandler extends EmailVerificationHandler {
  constructor(
    private readonly users: UserRepository,
    private readonly mailer: Mailer,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerHandler('emailVerification', this);
  }

  async send({ email, url }: EmailVerificationLink) {
    await this.mailer.send(VerifyEmailMail, { to: email, data: { url } });
  }

  markVerified(userId: string, email: string) {
    return this.users.markVerified(userId, email);
  }

  isVerified(user: unknown) {
    return (user as User | null)?.verified === true;
  }
}
