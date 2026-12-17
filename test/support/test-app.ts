import { PGlite } from '@electric-sql/pglite';
import { PasswordHasher } from '@nestjs/authentication';
import { getQueueToken } from '@nestjs/bullmq';
import type { DynamicModule, INestApplication, Type } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { InMemoryDisk, STORAGE_MODULE_OPTIONS } from '@nestjs/storage';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { App } from 'supertest/types.js';
import { AppModule } from '#/app.module';
import { APP_OPTIONS, configureApp } from '#/configure-app';
import { relations } from '#/database';
import { MAIL_QUEUE } from '#/platform/mail/mail.constants';
import { MailJobs } from '#/platform/mail/mail.jobs';
import { REDIS_CLIENT } from '#/platform/queue/redis-client';
import type { JobHandler } from '#/platform/queue/utils/job-handler';
import { PRIVATE_DISK, PUBLIC_DISK } from '#/platform/storage/storage.config';
import { e2eEnv } from './e2e-env.js';
import { FakeQueue } from './fake-queue.js';
import { FakeRedis } from './fake-redis.js';

// Where the local driver serves files: the API itself, on PORT (default 3000).
export const TEST_API_URL = 'http://localhost:3000';

export interface TestAppOptions {
  rateLimit?: boolean;
  controllers?: Type[];
  overrides?: { provide: unknown; useValue: unknown }[];
  imports?: (Type | DynamicModule)[];
  // The app's own queues (`mail`) are always faked; listing one here replaces
  // its handler.
  queues?: { name: string; handler: Type<JobHandler<never>> }[];
}

/**
 * Boots the real AppModule for an e2e test, with its outside world faked:
 *
 * - Database: a fresh in-memory PGlite per call, with every migration in
 *   ./drizzle applied, so tests never share data.
 * - Email: the mail transport is an InMemoryMailTransport, returned as
 *   `mailbox`; sent emails land there instead of SMTP.
 * - Queues: every queue (the app's `mail` plus `queues`) is a FakeQueue that
 *   runs the real handler (e.g. MailJobs) as soon as a job is added, so an
 *   email queued during a request is in `mailbox` when the response arrives.
 *   No Redis and no BullMQ workers: the e2e project in vitest.config.ts sets
 *   QUEUE_WORKERS=false.
 * - REDIS_CLIENT (the /ready ping) is a FakeRedis, returned as `redis` so a
 *   test can make it fail.
 * - Files: the `public` and `private` disks are InMemoryDisks with the local
 *   driver's URLs, returned as `storage` (`keys()` lists what each holds), so
 *   no test touches the file system or the network.
 *
 * Call `close()` in afterEach/afterAll to stop the app and free PGlite.
 */
export async function createTestApp({
  rateLimit = false,
  controllers = [],
  overrides = [],
  imports = [],
  queues: extraQueues = [],
}: TestAppOptions = {}) {
  const appQueues = [{ name: MAIL_QUEUE, handler: MailJobs }];
  const queues = [
    ...appQueues.filter(
      ({ name }) => !extraQueues.some((extra) => extra.name === name),
    ),
    ...extraQueues,
  ];
  const client = new PGlite();
  const db = drizzle({ client, relations });
  await migrate(db, { migrationsFolder: './drizzle' });
  const mailbox = new InMemoryMailTransport();

  const fakeQueues: Record<string, FakeQueue> = {};
  const redis = new FakeRedis();
  const storage = {
    public: new InMemoryDisk({ publicUrl: `${TEST_API_URL}/public` }),
    private: new InMemoryDisk({
      signedUrls: {
        baseUrl: `${TEST_API_URL}/files`,
        keys: [e2eEnv.STORAGE_SIGNING_KEY],
      },
    }),
  };

  let builder = Test.createTestingModule({
    imports: [AppModule, ...imports],
    controllers,
  })
    .overrideProvider(getDrizzleToken())
    .useValue(db)
    .overrideProvider(MailTransport)
    .useValue(mailbox)
    .overrideProvider(REDIS_CLIENT)
    .useValue(redis)
    .overrideProvider(STORAGE_MODULE_OPTIONS)
    .useValue({
      default: PRIVATE_DISK,
      disks: { [PUBLIC_DISK]: storage.public, [PRIVATE_DISK]: storage.private },
    })
    // The default scrypt cost takes ~0.3 s and 128 MiB per hash.
    .overrideProvider(PasswordHasher)
    .useValue(new PasswordHasher({ logN: 10 }));
  for (const { name } of queues) {
    fakeQueues[name] = new FakeQueue(name);
    builder = builder
      .overrideProvider(getQueueToken(name))
      .useValue(fakeQueues[name]);
  }
  for (const { provide, useValue } of overrides) {
    builder = builder.overrideProvider(provide).useValue(useValue);
  }
  if (!rateLimit) {
    builder = builder
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true });
  }

  const nestApp = (
    await builder.compile()
  ).createNestApplication<NestExpressApplication>(APP_OPTIONS);
  configureApp(nestApp);
  await nestApp.init();
  for (const { name, handler } of queues) {
    fakeQueues[name].handler = nestApp.get(handler, { strict: false });
  }
  const app = nestApp as unknown as INestApplication<App>;

  return {
    app,
    db,
    mailbox,
    queues: fakeQueues,
    redis,
    storage,
    close: async () => {
      await app.close();
      await client.close();
    },
  };
}
