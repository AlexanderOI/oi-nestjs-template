import { type INestApplication, Logger } from '@nestjs/common';
import type { InMemoryMailTransport } from '@nestjs/mail';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { UserEmailVerificationHandler } from '#/auth/handlers/email-verification.handler';
import { VerifyEmailMail } from '#/auth/mails/verify-email.mail';
import { MailQueue } from '#/mail/mail.queue';
import { ENQUEUE_TIMEOUT_MS } from '#/queue/enqueue';
import { createTestApp } from './support/test-app.js';

// BullMQ's add() never settles while Redis is unreachable.
const hangingAdd = () => new Promise<never>(() => {});
const ENQUEUE_TIMEOUT = 50;

// Auth emails go through the `mail` queue. createTestApp replaces it with a
// FakeQueue that runs the real MailJobs at once, so mails land in `mailbox`.
describe('Mail queue (e2e)', () => {
  let app: INestApplication<App>;
  let mailbox: InMemoryMailTransport;
  let queues: Awaited<ReturnType<typeof createTestApp>>['queues'];
  let close: () => Promise<void>;
  let seq = 0;

  beforeAll(async () => {
    ({ app, mailbox, queues, close } = await createTestApp({
      overrides: [{ provide: ENQUEUE_TIMEOUT_MS, useValue: ENQUEUE_TIMEOUT }],
    }));
  });

  afterAll(() => close());

  afterEach(() => vi.restoreAllMocks());

  const post = (path: string, body: object = {}, token?: string) => {
    const req = request(app.getHttpServer()).post(path).send(body);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
  const newUser = async () => {
    const username = `mail_${++seq}`;
    const user = {
      email: `${username}@example.com`,
      username,
      name: username,
      password: 'secret-123',
    };
    await post('/auth/sign-up', user).expect(201);
    return user;
  };
  const jobsTo = (to: string) =>
    queues.mail.jobs.filter((job) => (job.data as { to: string }).to === to);

  it('queues the verification email at sign-up, and it arrives', async () => {
    const user = await newUser();

    const [job] = jobsTo(user.email);
    expect(job).toMatchObject({
      name: 'verify-email',
      status: 'completed',
      data: { template: 'verify-email', to: user.email },
    });
    expect(job.id).toMatch(/^verify-email-[0-9a-f]{32}$/);
    const mail = mailbox.assertSent({ to: user.email });
    expect(job.data).toEqual({
      template: 'verify-email',
      to: user.email,
      data: { url: mail.link('/verify-email').toString() },
    });
  });

  it('queues the reset email at forgot-password', async () => {
    const user = await newUser();

    await post('/auth/forgot-password', { email: user.email }).expect(202);

    // The reset link is issued after the request returns.
    const job = await vi.waitFor(() => {
      const found = jobsTo(user.email).find(
        (queued) => queued.name === 'reset-password',
      );
      expect(found).toBeDefined();
      return found!;
    });
    expect(job).toMatchObject({
      status: 'completed',
      data: { template: 'reset-password', to: user.email },
    });
    expect(job.id).toMatch(/^reset-password-[0-9a-f]{32}$/);
    mailbox.assertSent({ to: user.email, subject: 'Reset your password' });
  });

  it('answers sign-up 201 when SMTP fails: the job is recorded as failed', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(mailbox, 'send').mockRejectedValue(
      new Error('SMTP connection refused'),
    );

    const user = await newUser();

    expect(jobsTo(user.email)).toMatchObject([
      { status: 'failed', failedReason: 'SMTP connection refused' },
    ]);
  });

  it('answers resend with 500 when the job cannot be queued', async () => {
    const user = await newUser();
    const { accessToken } = (
      await post('/auth/sign-in', {
        email: user.email,
        password: user.password,
      }).expect(200)
    ).body as { accessToken: string };
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(queues.mail, 'add').mockRejectedValue(
      new Error('Connection is closed.'),
    );

    const res = await post('/auth/verify-email/resend', {}, accessToken).expect(
      500,
    );

    expect(res.body).toEqual({
      statusCode: 500,
      error: 'Internal Server Error',
      message: 'Internal server error',
    });
  });

  it('answers sign-up 201 when the job cannot be queued', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(queues.mail, 'add').mockRejectedValue(
      new Error('Connection is closed.'),
    );

    const user = await newUser();

    mailbox.assertNotSent({ to: user.email });
  });

  describe('when Redis does not answer (add() never settles)', () => {
    const signIn = async (user: { email: string; password: string }) =>
      (
        (
          await post('/auth/sign-in', {
            email: user.email,
            password: user.password,
          }).expect(200)
        ).body as { accessToken: string }
      ).accessToken;

    it('answers sign-up 201 after the enqueue timeout, and logs it', async () => {
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      vi.spyOn(queues.mail, 'add').mockImplementation(hangingAdd);

      const started = Date.now();
      const user = await newUser();

      expect(Date.now() - started).toBeLessThan(2000);
      expect(error).toHaveBeenCalledWith(
        'Could not queue the verification email',
        expect.objectContaining({
          message: `Could not queue job verify-email within ${ENQUEUE_TIMEOUT} ms: is Redis reachable?`,
        }),
      );
      mailbox.assertNotSent({ to: user.email });
    });

    it('answers resend 500 after the enqueue timeout', async () => {
      const user = await newUser();
      const accessToken = await signIn(user);
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      vi.spyOn(queues.mail, 'add').mockImplementation(hangingAdd);

      const started = Date.now();
      const res = await post(
        '/auth/verify-email/resend',
        {},
        accessToken,
      ).expect(500);

      expect(Date.now() - started).toBeLessThan(2000);
      expect(res.body).toEqual({
        statusCode: 500,
        error: 'Internal Server Error',
        message: 'Internal server error',
      });
    });

    it('answers forgot-password 202, and logs the failed request', async () => {
      const user = await newUser();
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const add = vi
        .spyOn(queues.mail, 'add')
        .mockImplementation(hangingAdd);

      await post('/auth/forgot-password', { email: user.email }).expect(202);

      // The link is issued after the answer; its queueing gives up in time.
      await vi.waitFor(
        () =>
          expect(error).toHaveBeenCalledWith(
            'A password reset request failed',
            expect.stringContaining(
              `Could not queue job reset-password within ${ENQUEUE_TIMEOUT} ms`,
            ),
          ),
        { timeout: 2000 },
      );
      expect(add).toHaveBeenCalledOnce();
      mailbox.assertNotSent({ to: user.email, subject: 'Reset your password' });
    });
  });

  it('sends one email when the same link is queued twice', async () => {
    const to = 'twice@example.com';
    const link = {
      userId: 'u1',
      email: to,
      url: 'http://app.test/verify-email?token=same',
      expiresAt: new Date(Date.now() + 60_000),
    };
    const handler = app.get(UserEmailVerificationHandler, { strict: false });

    await handler.send(link);
    await handler.send(link);

    expect(jobsTo(to)).toHaveLength(1);
    expect(mailbox.filter({ to })).toHaveLength(1);

    // Another link is another email.
    await handler.send({ ...link, url: `${link.url}-2` });
    expect(mailbox.filter({ to })).toHaveLength(2);
  });

  it('adds nothing for a job id already in the queue', async () => {
    const to = 'same-id@example.com';
    const mails = app.get(MailQueue, { strict: false });
    const send = () =>
      mails.send(
        VerifyEmailMail,
        { to, data: { url: 'http://app.test/verify-email?token=x' } },
        { jobId: 'same-id' },
      );

    await send();
    await send();

    expect(mailbox.filter({ to })).toHaveLength(1);
  });
});
