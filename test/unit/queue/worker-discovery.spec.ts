import { createServer } from 'node:net';
import { BullModule } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { DiscoveryModule, DiscoveryService } from '@nestjs/core';
import { Mailer } from '@nestjs/mail';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Worker } from 'bullmq';
import { MAIL_QUEUE } from '#/mail/mail.constants';
import { MailJobs } from '#/mail/mail.jobs';
import { MailProcessor } from '#/mail/mail.processor';
import { MailTemplates } from '#/mail/mail-templates';
import { workerProvider } from '#/queue/worker.provider';

const CLOSE_TIMEOUT_MS = 3000;

/** A port the OS just handed out and released: nothing listens on it. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** @nestjs/bullmq's BullExplorer (not exported): it starts the workers. */
interface Explorer {
  workers: Worker[];
}

/**
 * The real @nestjs/bullmq discovery, on a module like MailModule: does
 * workerProvider() give BullExplorer a worker for MailProcessor or not?
 */
async function boot(queueWorkers: boolean) {
  // Redis is "down", and nothing needs it to be up.
  const redisUrl = `redis://127.0.0.1:${await closedPort()}`;
  const moduleRef = await Test.createTestingModule({
    imports: [
      DiscoveryModule,
      BullModule.forRoot({ connection: { url: redisUrl } }),
      BullModule.registerQueue({ name: MAIL_QUEUE }),
    ],
    providers: [
      MailTemplates,
      MailJobs,
      { provide: Mailer, useValue: { send: vi.fn() } },
      workerProvider(MailProcessor),
      {
        provide: ConfigService,
        useValue: {
          get: (key: string) =>
            key === 'QUEUE_WORKERS' ? queueWorkers : undefined,
        },
      },
    ],
  }).compile();
  await moduleRef.init();
  const explorer = moduleRef
    .get(DiscoveryService)
    .getProviders()
    .find((wrapper) => wrapper.name === 'BullExplorer')?.instance as
    | Explorer
    | undefined;
  if (!explorer) throw new Error('BullExplorer not found');
  return { moduleRef, explorer };
}

/**
 * With Redis down, a graceful close waits on connections that never become
 * ready: force-close the workers first, and bound the whole close.
 */
async function close({ moduleRef, explorer }: {
  moduleRef: TestingModule;
  explorer: Explorer;
}) {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      (async () => {
        await Promise.all(explorer.workers.map((worker) => worker.close(true)));
        await moduleRef.close();
      })(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`close took over ${CLOSE_TIMEOUT_MS} ms`)),
          CLOSE_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

describe('worker discovery (real @nestjs/bullmq, Redis down)', () => {
  it('starts no worker when QUEUE_WORKERS is false', async () => {
    const app = await boot(false);
    try {
      expect(app.moduleRef.get(MailProcessor)).toBeNull();
      expect(app.explorer.workers).toHaveLength(0);
    } finally {
      await close(app);
    }
  });

  it('starts one worker, for MailProcessor with its dependencies, when true', async () => {
    const app = await boot(true);
    try {
      const processor = app.moduleRef.get(MailProcessor);
      expect(processor).toBeInstanceOf(MailProcessor);
      expect(app.explorer.workers).toHaveLength(1);
      const [worker] = app.explorer.workers;
      expect(worker.name).toBe(MAIL_QUEUE);
      expect(processor.worker).toBe(worker);
      // @OnWorkerEvent('failed') is wired: failed attempts get logged.
      expect(worker.listenerCount('failed')).toBe(1);
      // MailJobs was injected: an unknown template fails for good.
      await expect(
        processor.process({
          id: '1',
          name: 'nope',
          data: { template: 'nope', to: 'ada@example.com', data: {} },
        }),
      ).rejects.toThrow('Unknown mail template "nope"');
    } finally {
      await close(app);
    }
  });
});
