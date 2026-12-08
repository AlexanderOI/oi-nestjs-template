import { Injectable } from '@nestjs/common';
import { html, type Mailable } from '@nestjs/mail';

export interface ResetPasswordData {
  url: string;
}

@Injectable()
export class ResetPasswordMail implements Mailable<ResetPasswordData> {
  render({ url }: ResetPasswordData) {
    return {
      subject: 'Reset your password',
      html: html`
        <p>Someone asked to reset the password of your account.</p>
        <p><a href="${url}">Choose a new password</a></p>
        <p>The link expires in 1 hour. If it was not you, ignore this email.</p>
      `,
    };
  }
}
