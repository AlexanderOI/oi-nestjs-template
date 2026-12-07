import { PGlite } from '@electric-sql/pglite';
import { PasswordHasher } from '@nestjs/authentication';
import type { INestApplication, Type } from '@nestjs/common';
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

export interface TestAppOptions {
  /** Keep the request limits on. Off by default, so tests can repeat calls. */
  rateLimit?: boolean;
  /** Extra controllers mounted next to the app's, e.g. routes for a test. */
  controllers?: Type[];
  /** Providers replaced for this app, e.g. a shorter timeout. */
  overrides?: { provide: unknown; useValue: unknown }[];
}

/**
 * The real AppModule on an in-memory PostgreSQL (PGlite) with the migrations
 * applied: no Docker, and a fresh database for each call. Emails land in
 * `mailbox` instead of being sent.
 */
export async function createTestApp({
  rateLimit = false,
  controllers = [],
  overrides = [],
}: TestAppOptions = {}) {
  const client = new PGlite();
  const db = drizzle({ client, relations });
  await migrate(db, { migrationsFolder: './drizzle' });
  const mailbox = new InMemoryMailTransport();

  let builder = Test.createTestingModule({ imports: [AppModule], controllers })
    .overrideProvider(getDrizzleToken())
    .useValue(db)
    .overrideProvider(MailTransport)
    .useValue(mailbox)
    // The default scrypt cost takes ~0.3 s and 128 MiB per hash.
    .overrideProvider(PasswordHasher)
    .useValue(new PasswordHasher({ logN: 10 }));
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
  const app = nestApp as unknown as INestApplication<App>;

  return {
    app,
    db,
    mailbox,
    close: async () => {
      await app.close();
      await client.close();
    },
  };
}
