import { Injectable } from '@nestjs/common';
import { html, type Mailable, type Mailer } from '@nestjs/mail';
import { UnrecoverableError } from 'bullmq';
import { MailJobs } from '#/mail/mail.jobs';
import { MailTemplates } from '#/mail/mail-templates';

@Injectable()
class HelloMail implements Mailable<{ name: string }> {
  render({ name }: { name: string }) {
    return { subject: 'Hello', html: html`<p>Hi ${name}</p>` };
  }
}

function setup() {
  const templates = new MailTemplates();
  templates.register('hello', HelloMail);
  const send = vi.fn().mockResolvedValue({ messageId: '<m1@test>' });
  const jobs = new MailJobs(templates, { send } as unknown as Mailer);
  return { jobs, send };
}

const job = (template: string) => ({
  id: 'hello-1',
  name: template,
  data: { template, to: 'ada@example.com', data: { name: 'Ada' } },
});

describe('MailJobs', () => {
  it('sends the mail class registered for the template, once, keyed by the job id', async () => {
    const { jobs, send } = setup();

    await expect(jobs.handle(job('hello'))).resolves.toEqual({
      messageId: '<m1@test>',
    });

    // BullMQ owns the retries: the mailer makes a single attempt per run.
    expect(send).toHaveBeenCalledExactlyOnceWith(HelloMail, {
      to: 'ada@example.com',
      data: { name: 'Ada' },
      retry: false,
      idempotencyKey: 'hello-1',
    });
  });

  it('fails an unknown template for good, without sending', async () => {
    const { jobs, send } = setup();

    const run = jobs.handle(job('nope'));

    await expect(run).rejects.toBeInstanceOf(UnrecoverableError);
    await expect(run).rejects.toThrow('Unknown mail template "nope"');
    expect(send).not.toHaveBeenCalled();
  });

  it('rethrows a mailer error, so BullMQ retries the job', async () => {
    const { jobs, send } = setup();
    const smtp = new Error('SMTP connection refused');
    send.mockRejectedValue(smtp);

    const run = jobs.handle(job('hello'));

    await expect(run).rejects.toBe(smtp);
    await expect(run).rejects.not.toBeInstanceOf(UnrecoverableError);
  });
});
