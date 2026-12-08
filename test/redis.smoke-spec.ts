import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { PasswordHasher } from '@nestjs/authentication';
import { getQueueToken, getSharedConfigToken } from '@nestjs/bullmq';
import { type INestApplication, Logger } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { Queue } from 'bullmq';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { Redis } from 'ioredis';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '#/app.module';
import { VerifyEmailMail } from '#/auth/mails/verify-email.mail';
import { configureApp } from '#/configure-app';
import { relations } from '#/database/relations';
import { MAIL_QUEUE } from '#/mail/mail.constants';
import { MailQueue } from '#/mail/mail.queue';
import { sharedQueueOptions } from '#/queue/queue.module';

// The app with real BullMQ queues and workers on the Redis at REDIS_URL,
// under a prefix of its own, so another app's workers on that Redis (and
// ours on theirs) never see these jobs. The database is PGlite, emails land
// in `mailbox`.
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
const prefix = `oi-smoke-${randomUUID().slice(0, 8)}`;
const WAIT = { timeout: 10_000, interval: 50 };

async function assertRedisReachable() {
  const redis = new Redis(redisUrl, {
    lazyConnect: true,
    connectTimeout: 2000,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
  });
  redis.on('error', () => {});
  try {
    await redis.connect();
    await redis.ping();
  } catch {
    throw new Error(`Redis not reachable at ${redisUrl}: run bun run db:up`);
  } finally {
    redis.disconnect();
  }
}

async function removeLeftovers() {
  const redis = new Redis(redisUrl);
  try {
    const keys = await redis.keys(`${prefix}:*`);
    if (keys.length) await redis.del(...keys);
  } finally {
    await redis.quit();
  }
}

describe('Queues on a real Redis (smoke)', () => {
  let app: INestApplication<App>;
  let pglite: PGlite;
  let mailbox: InMemoryMailTransport;
  let inspect: Queue;
  let closed = false;

  beforeAll(async () => {
    await assertRedisReachable();
    pglite = new PGlite();
    const db = drizzle({ client: pglite, relations });
    await migrate(db, { migrationsFolder: './drizzle' });
    mailbox = new InMemoryMailTransport();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(getDrizzleToken())
      .useValue(db)
      .overrideProvider(MailTransport)
      .useValue(mailbox)
      .overrideProvider(getSharedConfigToken())
      .useValue({ ...sharedQueueOptions(redisUrl), prefix })
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    const nestApp = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(nestApp);
    await nestApp.init();
    app = nestApp as unknown as INestApplication<App>;
    inspect = new Queue(MAIL_QUEUE, { connection: { url: redisUrl }, prefix });
  });

  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    if (app && !closed) await app.close();
    await pglite?.close();
    if (inspect) {
      await inspect.obliterate({ force: true });
      await inspect.close();
    }
    await removeLeftovers();
  });

  const mails = () => app.get(MailQueue);
  const stateOf = async (id: string) => (await inspect.getJob(id))?.getState();

  it('answers concurrent /ready probes on a fresh Redis connection', async () => {
    const server = app.getHttpServer();
    const [a, b] = await Promise.all([
      request(server).get('/ready'),
      request(server).get('/ready'),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
  });

  it('sends the sign-up email from the real worker', async () => {
    const email = 'smoke-signup@example.com';
    await request(app.getHttpServer())
      .post('/auth/sign-up')
      .send({ email, username: 'smoke', name: 'Smoke', password: 'secret-123' })
      .expect(201);

    await vi.waitFor(() => mailbox.assertSent({ to: email }), WAIT);
  });

  it('sends one email for the same jobId added twice', async () => {
    const to = 'smoke-dedupe@example.com';
    const data = { url: 'http://app.test/verify-email?token=x' };
    for (let i = 0; i < 2; i++) {
      await mails().send(
        VerifyEmailMail,
        { to, data },
        { jobId: 'smoke-dedupe' },
      );
    }

    await vi.waitFor(
      async () => expect(await stateOf('smoke-dedupe')).toBe('completed'),
      WAIT,
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(mailbox.filter({ to })).toHaveLength(1);
  });

  it('retries a failing transport, then fails the job and logs every attempt', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const error = vi.spyOn(Logger.prototype, 'error');
    for (let i = 0; i < 3; i++) mailbox.failNext(new Error('SMTP down'));
    const queue = app.get<Queue>(getQueueToken(MAIL_QUEUE));
    await queue.add(
      'verify-email',
      {
        template: 'verify-email',
        to: 'smoke-fail@example.com',
        data: { url: 'http://app.test/verify-email?token=y' },
      },
      {
        jobId: 'smoke-fail',
        attempts: 3,
        backoff: { type: 'fixed', delay: 100 },
      },
    );

    await vi.waitFor(
      async () => expect(await stateOf('smoke-fail')).toBe('failed'),
      WAIT,
    );
    const job = await inspect.getJob('smoke-fail');
    expect(job?.attemptsMade).toBe(3);
    expect(job?.failedReason).toBe('SMTP down');
    const about = (calls: unknown[][]) =>
      calls
        .map(([message]) => message)
        .filter((m) => String(m).includes('smoke-fail'));
    await vi.waitFor(() => {
      expect(about(warn.mock.calls)).toEqual([
        'Mail job smoke-fail (verify-email) failed, attempt 1/3: SMTP down',
        'Mail job smoke-fail (verify-email) failed, attempt 2/3: SMTP down',
      ]);
      expect(about(error.mock.calls)).toEqual([
        'Mail job smoke-fail (verify-email) failed for good after 3/3 attempts: SMTP down',
      ]);
    }, WAIT);
  });

  it('finishes the active job before closing on SIGTERM', async () => {
    const to = 'smoke-sigterm@example.com';
    const send = mailbox.send.bind(mailbox);
    let started = false;
    vi.spyOn(mailbox, 'send').mockImplementation(async (message) => {
      started = true;
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return send(message);
    });
    await mails().send(
      VerifyEmailMail,
      { to, data: { url: 'http://app.test/verify-email?token=z' } },
      { jobId: 'smoke-sigterm' },
    );
    await vi.waitFor(() => expect(started).toBe(true), WAIT);

    const closeWithSignal = app.close as (signal?: string) => Promise<void>;
    closed = true;
    await closeWithSignal.call(app, 'SIGTERM');

    mailbox.assertSent({ to });
    expect(await stateOf('smoke-sigterm')).toBe('completed');
  });
});
