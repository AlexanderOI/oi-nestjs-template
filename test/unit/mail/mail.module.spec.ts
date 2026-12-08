import { getQueueOptionsToken, getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { MAIL_JOB_OPTIONS, MAIL_QUEUE } from '#/mail/mail.constants';
import { MailModule } from '#/mail/mail.module';
import { DEFAULT_JOB_OPTIONS } from '#/queue/queue.constants';

describe('MAIL_JOB_OPTIONS', () => {
  it('retries 8 times with exponential backoff from 30 s, about 1 h in total', () => {
    expect(MAIL_JOB_OPTIONS.attempts).toBe(8);
    expect(MAIL_JOB_OPTIONS.backoff).toEqual({
      type: 'exponential',
      delay: 30_000,
    });
    let totalMs = 0;
    for (let retry = 1; retry < MAIL_JOB_OPTIONS.attempts; retry++) {
      totalMs += MAIL_JOB_OPTIONS.backoff.delay * 2 ** (retry - 1);
    }
    expect(totalMs).toBe(3_810_000); // 63.5 min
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
