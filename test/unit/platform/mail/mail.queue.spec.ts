import { Injectable } from '@nestjs/common';
import { html, type Mailable } from '@nestjs/mail';
import type { Queue } from 'bullmq';
import { MailQueue } from '#/platform/mail/mail.queue';
import { MailTemplates } from '#/platform/mail/mail.templates';
import { EnqueueTimeoutError } from '#/platform/queue/utils/enqueue';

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

function setup(add = vi.fn().mockResolvedValue({ id: 'hello-1' })) {
  const templates = new MailTemplates();
  templates.register('hello', HelloMail);
  const mails = new MailQueue({ add } as unknown as Queue, templates, 1000);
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

  describe('when Redis does not take the job', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('rejects after the enqueue timeout instead of hanging', async () => {
      // BullMQ's add() never settles while Redis is unreachable.
      const { mails } = setup(vi.fn(() => new Promise(() => {})));

      const sent = mails.send(HelloMail, {
        to: 'ada@example.com',
        data: { name: 'Ada' },
      });
      const outcome = expect(sent).rejects.toThrow(
        new EnqueueTimeoutError('hello', 1000),
      );
      await vi.advanceTimersByTimeAsync(999);
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(1);

      await outcome;
      await expect(sent).rejects.toThrow(
        'Could not queue job hello within 1000 ms: is Redis reachable?',
      );
      expect(vi.getTimerCount()).toBe(0);
    });

    it('clears its timer when the job is added in time', async () => {
      const { mails } = setup();

      await expect(
        mails.send(HelloMail, { to: 'ada@example.com', data: { name: 'Ada' } }),
      ).resolves.toEqual({ id: 'hello-1' });
      expect(vi.getTimerCount()).toBe(0);
    });

    it('passes on an error from add()', async () => {
      const { mails } = setup(
        vi.fn().mockRejectedValue(new Error('Connection is closed.')),
      );

      await expect(
        mails.send(HelloMail, { to: 'ada@example.com', data: { name: 'Ada' } }),
      ).rejects.toThrow('Connection is closed.');
      expect(vi.getTimerCount()).toBe(0);
    });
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
