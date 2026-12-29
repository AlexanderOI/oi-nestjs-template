import type { ConfigService } from '@nestjs/config';
import {
  LogMailTransport,
  type MailModuleOptions,
  SmtpTransport,
} from '@nestjs/mail';
import type { EnvironmentVariables } from '#/platform/config/env.validation';

type Config = ConfigService<EnvironmentVariables, true>;

/** Without SMTP_URL the emails are only logged. */
export function createMailOptions(config: Config): MailModuleOptions {
  const smtpUrl = config.get('SMTP_URL', { infer: true });

  return {
    transport: smtpUrl
      ? new SmtpTransport({ url: smtpUrl })
      : new LogMailTransport(),
    from: config.get('MAIL_FROM', { infer: true }),
  };
}
