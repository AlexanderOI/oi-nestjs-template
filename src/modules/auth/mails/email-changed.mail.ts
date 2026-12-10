import { Injectable } from '@nestjs/common';
import { html, type Mailable } from '@nestjs/mail';

export interface EmailChangedData {
  newEmail: string;
}

// No link or token: it goes to an address that no longer controls the account.
@Injectable()
export class EmailChangedMail implements Mailable<EmailChangedData> {
  render({ newEmail }: EmailChangedData) {
    return {
      subject: 'Your email was changed',
      html: html`
        <p>The email of your account was changed to ${newEmail}.</p>
        <p>
          Every other session was signed out. If it was not you, contact support
          at once.
        </p>
      `,
    };
  }
}
