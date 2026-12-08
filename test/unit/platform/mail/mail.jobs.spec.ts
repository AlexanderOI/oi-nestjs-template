import { Injectable, Logger } from '@nestjs/common';
import { html, type Mailable, type Mailer } from '@nestjs/mail';
import { UnrecoverableError } from 'bullmq';
import { MailJobs } from '#/platform/mail/mail.jobs';
import { MailTemplates } from '#/platform/mail/mail-templates';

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

describe('MailJobs.logFailure', () => {
  afterEach(() => vi.restoreAllMocks());

  function spies() {
    return {
      warn: vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {}),
      error: vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {}),
    };
  }
  const failed = (attemptsMade: number, attempts?: number) => ({
    ...job('hello'),
    attemptsMade,
    opts: attempts === undefined ? {} : { attempts },
  });
  const logged = (...calls: unknown[][]) => JSON.stringify(calls);

  it('warns about an attempt that will be retried, without the recipient or the data', () => {
    const { jobs } = setup();
    const { warn, error } = spies();

    jobs.logFailure(failed(2, 8), new Error('SMTP connection refused'));

    expect(warn).toHaveBeenCalledExactlyOnceWith(
      'Mail job hello-1 (hello) failed, attempt 2/8: SMTP connection refused',
    );
    expect(error).not.toHaveBeenCalled();
    expect(logged(...warn.mock.calls)).not.toMatch(/ada@example\.com|Ada/);
  });

  it('logs an error when the last attempt fails', () => {
    const { jobs } = setup();
    const { warn, error } = spies();
    const smtp = new Error('SMTP connection refused');

    jobs.logFailure(failed(8, 8), smtp);

    expect(error).toHaveBeenCalledExactlyOnceWith(
      'Mail job hello-1 (hello) failed for good after 8/8 attempts: SMTP connection refused',
      smtp.stack,
    );
    expect(warn).not.toHaveBeenCalled();
  });

  // The recipient and the data hold a live token link: even the final error,
  // logged with the stack, must not leak them.
  it('logs the final attempt once as an error, without the recipient or the token link', () => {
    const { jobs } = setup();
    const { warn, error } = spies();
    const withToken = {
      ...failed(8, 8),
      data: {
        template: 'hello',
        to: 'a@b.c',
        data: { url: 'http://x?token=s' },
      },
    };

    jobs.logFailure(withToken, new Error('SMTP connection refused'));

    expect(error).toHaveBeenCalledOnce();
    expect(warn).not.toHaveBeenCalled();
    const output = logged(...error.mock.calls);
    expect(output).not.toContain('a@b.c');
    expect(output).not.toContain('token=s');
  });

  it('logs an error at once for an UnrecoverableError', () => {
    const { jobs } = setup();
    const { warn, error } = spies();
    const unknown = new UnrecoverableError('Unknown mail template "nope"');

    jobs.logFailure(failed(1, 8), unknown);

    expect(error).toHaveBeenCalledExactlyOnceWith(
      'Mail job hello-1 (hello) failed for good after 1/8 attempts: Unknown mail template "nope"',
      unknown.stack,
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it('counts a job without attempts as a single attempt', () => {
    const { jobs } = setup();
    const { error } = spies();

    jobs.logFailure(failed(1), new Error('boom'));

    expect(error).toHaveBeenCalledWith(
      'Mail job hello-1 (hello) failed for good after 1/1 attempts: boom',
      expect.any(String),
    );
  });
});
