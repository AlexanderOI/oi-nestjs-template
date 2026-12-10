import { Injectable } from '@nestjs/common';
import { html, type Mailable } from '@nestjs/mail';

export interface ChangeEmailData {
  url: string;
}

@Injectable()
export class ChangeEmailMail implements Mailable<ChangeEmailData> {
  render({ url }: ChangeEmailData) {
    return {
      subject: 'Confirm your new email',
      html: html`
        <p>Someone asked to use this address for their account.</p>
        <p><a href="${url}">Confirm the new email</a></p>
        <p>
          Open the link while signed in to the account. It expires in 24 hours.
          If it was not you, ignore this email.
        </p>
      `,
    };
  }
}
