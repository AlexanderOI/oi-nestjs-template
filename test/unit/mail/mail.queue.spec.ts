import { Injectable } from '@nestjs/common';
import { html, type Mailable } from '@nestjs/mail';
import type { Queue } from 'bullmq';
import { MailQueue } from '#/mail/mail.queue';
import { MailTemplates } from '#/mail/mail-templates';

@Injectable()
class HelloMail implements Mailable<{ name: string }> {
  render({ name }: { name: string }) {
    return { subject: 'Hello', html: html`<p>Hi ${name}</p>` };
  }
}

@Injectable()
class UnknownMail implements Mailable<{ name: string }> {
  render({ name }: { name: string }) {
    return { subject: 'Unknown', html: html`<p>${name}</p>` };
  }
}

function setup() {
  const templates = new MailTemplates();
  templates.register('hello', HelloMail);
  const add = vi.fn().mockResolvedValue({ id: 'hello-1' });
  const mails = new MailQueue({ add } as unknown as Queue, templates);
  return { mails, add };
}

describe('MailQueue', () => {
  it('adds a serializable job named after the template, with the job id', async () => {
    const { mails, add } = setup();

    await mails.send(
      HelloMail,
      { to: 'ada@example.com', data: { name: 'Ada' } },
      { jobId: 'hello-1' },
    );

    expect(add).toHaveBeenCalledExactlyOnceWith(
      'hello',
      { template: 'hello', to: 'ada@example.com', data: { name: 'Ada' } },
      { jobId: 'hello-1' },
    );
  });

  it('lets BullMQ pick the id when none is given', async () => {
    const { mails, add } = setup();

    await mails.send(HelloMail, {
      to: 'ada@example.com',
      data: { name: 'Ada' },
    });

    expect(add).toHaveBeenCalledExactlyOnceWith(
      'hello',
      { template: 'hello', to: 'ada@example.com', data: { name: 'Ada' } },
      {},
    );
  });

  it('refuses a mail class no template is registered for', async () => {
    const { mails, add } = setup();

    await expect(
      mails.send(UnknownMail, { to: 'ada@example.com', data: { name: 'Ada' } }),
    ).rejects.toThrow('UnknownMail is not a registered mail template');
    expect(add).not.toHaveBeenCalled();
  });

  it("refuses a job id with ':', which BullMQ rejects", async () => {
    const { mails, add } = setup();

    await expect(
      mails.send(
        HelloMail,
        { to: 'ada@example.com', data: { name: 'Ada' } },
        { jobId: 'hello:1' },
      ),
    ).rejects.toThrow("A mail job id cannot contain ':'");
    expect(add).not.toHaveBeenCalled();
  });
});

describe('MailTemplates', () => {
  it('maps a key to its mail class and back', () => {
    const templates = new MailTemplates();
    templates.register('hello', HelloMail);

    expect(templates.get('hello')).toBe(HelloMail);
    expect(templates.keyOf(HelloMail)).toBe('hello');
    expect(templates.get('nope')).toBeUndefined();
    expect(templates.keyOf(UnknownMail)).toBeUndefined();
  });

  it('refuses a key taken by another mail class', () => {
    const templates = new MailTemplates();
    templates.register('hello', HelloMail);

    expect(() => templates.register('hello', HelloMail)).not.toThrow();
    expect(() => templates.register('hello', UnknownMail)).toThrow(
      'Mail template "hello" is already registered for HelloMail',
    );
  });
});
