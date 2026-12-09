import { Injectable } from '@nestjs/common';
import { html, type Mailable } from '@nestjs/mail';

export interface InvitationData {
  url: string;
  companyName: string;
}

@Injectable()
export class InvitationMail implements Mailable<InvitationData> {
  render({ url, companyName }: InvitationData) {
    return {
      subject: `You are invited to ${companyName}`,
      html: html`
        <p>You have been invited to join ${companyName}.</p>
        <p><a href="${url}">Accept the invitation</a></p>
        <p>
          The link expires in 72 hours. If you were not expecting it, ignore
          this email.
        </p>
      `,
    };
  }
}
