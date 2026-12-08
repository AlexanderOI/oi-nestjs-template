import { PGlite } from '@electric-sql/pglite';
import { PasswordHasher } from '@nestjs/authentication';
import { getQueueToken } from '@nestjs/bullmq';
import type { DynamicModule, INestApplication, Type } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { App } from 'supertest/types.js';
import { AppModule } from '#/app.module';
import { configureApp } from '#/configure-app';
import { relations } from '#/database/relations';
import { MAIL_QUEUE } from '#/mail/mail.constants';
import { MailJobs } from '#/mail/mail.jobs';
import type { JobHandler } from '#/queue/job-handler';
import { REDIS_CLIENT } from '#/queue/redis-client';
import { FakeQueue } from './fake-queue.js';
import { FakeRedis } from './fake-redis.js';

export interface TestAppOptions {
  rateLimit?: boolean;
  controllers?: Type[];
  overrides?: { provide: unknown; useValue: unknown }[];
  imports?: (Type | DynamicModule)[];
  // The app's own queues (`mail`) are always faked; listing one here replaces
  // its handler.
  queues?: { name: string; handler: Type<JobHandler<never>> }[];
}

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
  ).createNestApplication<NestExpressApplication>();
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
    close: async () => {
      await app.close();
      await client.close();
    },
  };
}
