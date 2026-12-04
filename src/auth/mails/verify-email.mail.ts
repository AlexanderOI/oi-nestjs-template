import { Injectable } from '@nestjs/common';
import { html, type Mailable } from '@nestjs/mail';

export interface VerifyEmailData {
  url: string;
}

@Injectable()
export class VerifyEmailMail implements Mailable<VerifyEmailData> {
  render({ url }: VerifyEmailData) {
    return {
      subject: 'Verify your email',
      html: html`
        <p>Confirm this is your email address:</p>
        <p><a href="${url}">Verify email</a></p>
        <p>
          The link expires in 24 hours. If you did not sign up, ignore this
          email.
        </p>
      `,
    };
  }
}
