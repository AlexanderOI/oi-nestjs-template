import { getQueueOptionsToken, getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { MAIL_JOB_OPTIONS, MAIL_QUEUE } from '#/platform/mail/mail.constants';
import { MailModule } from '#/platform/mail/mail.module';
import { DEFAULT_JOB_OPTIONS } from '#/platform/queue/queue.constants';

describe('MAIL_JOB_OPTIONS', () => {
  it('retries 8 times with exponential backoff from 30 s, about 1 h in total', () => {
    expect(MAIL_JOB_OPTIONS.attempts).toBe(8);
    expect(MAIL_JOB_OPTIONS.backoff).toEqual({
      type: 'exponential',
      delay: 30_000,
    });
    // BullMQ's exponential backoff waits delay * 2^(n - 1) before retry n.
    // 8 attempts = the first run + 7 retries, so 7 waits.
    const waitsMs = Array.from(
      { length: MAIL_JOB_OPTIONS.attempts - 1 },
      (_, i) => MAIL_JOB_OPTIONS.backoff.delay * 2 ** i,
    );
    expect(waitsMs.map((ms) => ms / 1000)).toEqual([
      30, 60, 120, 240, 480, 960, 1920,
    ]);
    // 3810 s = 63.5 min: the queue keeps retrying through an SMTP outage of
    // about an hour before the job fails for good.
    const totalSeconds = waitsMs.reduce((sum, ms) => sum + ms, 0) / 1000;
    expect(totalSeconds).toBe(3810);
    expect(totalSeconds / 60).toBe(63.5);
  });

  it('keeps completed jobs like every queue, failed ones only 24 h', () => {
    expect(MAIL_JOB_OPTIONS.removeOnComplete).toEqual(
      DEFAULT_JOB_OPTIONS.removeOnComplete,
    );
    expect(MAIL_JOB_OPTIONS.removeOnFail).toEqual({
      age: 24 * 3600,
      count: 5000,
    });
  });
});

describe('MailModule', () => {
  it('registers the mail queue with the mail job options', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              REDIS_URL: 'redis://cache.test:6379',
              MAIL_FROM: 'no-reply@example.com',
              QUEUE_WORKERS: false,
            }),
          ],
        }),
        MailModule,
      ],
    })
      .overrideProvider(getQueueToken(MAIL_QUEUE))
      .useValue({})
      .compile();

    expect(
      moduleRef.get(getQueueOptionsToken(MAIL_QUEUE), { strict: false }),
    ).toMatchObject({
      name: MAIL_QUEUE,
      connection: { url: 'redis://cache.test:6379' },
      defaultJobOptions: MAIL_JOB_OPTIONS,
    });
    await moduleRef.close();
  });
});
