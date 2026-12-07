import { Injectable, type Type } from '@nestjs/common';
import type { Mailable } from '@nestjs/mail';

/** A mail class, whatever data it renders. */
export type MailClass = Type<Mailable<never>>;

/**
 * Maps the template keys stored in mail jobs to the mail classes that render
 * them, so a job holds only plain data (`{ template, to, data }`). Each
 * feature registers its own mails, e.g. from the provider that sends them:
 * `templates.register('verify-email', VerifyEmailMail)`. A key ends up in
 * job ids: no ':'.
 */
@Injectable()
export class MailTemplates {
  private readonly byKey = new Map<string, MailClass>();
  private readonly byClass = new Map<MailClass, string>();

  register(key: string, mail: MailClass) {
    const existing = this.byKey.get(key);
    if (existing === mail) return;
    if (existing) {
      throw new Error(
        `Mail template "${key}" is already registered for ${existing.name}`,
      );
    }
    this.byKey.set(key, mail);
    this.byClass.set(mail, key);
  }

  get(key: string): MailClass | undefined {
    return this.byKey.get(key);
  }

  keyOf(mail: MailClass): string | undefined {
    return this.byClass.get(mail);
  }
}
