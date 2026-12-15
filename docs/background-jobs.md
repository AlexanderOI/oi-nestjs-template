# Background jobs and email

How queues and emails are built, and how to add one. Running Redis and workers in each environment is in [guide.md](guide.md#background-jobs-bullmq--redis); the rules every task follows are in [AGENTS.md](../AGENTS.md).

## Contents

- [Queues](#queues)
- [Adding a queue](#adding-a-queue)
- [Sending email](#sending-email)
- [Testing](#testing)

## Queues

`@nestjs/bullmq` on Redis (`docker-compose.yml`, `REDIS_URL`). `QueueModule` (`src/platform/queue/`) sets the connection and the default job options for every queue (`DEFAULT_JOB_OPTIONS`, `src/platform/queue/queue.constants.ts`): 5 attempts, exponential backoff from 1 s, completed jobs kept 24 h (max 1000), failed ones 7 days (max 5000).

A queue that needs other options passes them as `BullModule.registerQueue({ name, defaultJobOptions })`, spreading `DEFAULT_JOB_OPTIONS`. The `mail` queue is the working example (`MAIL_JOB_OPTIONS`, `src/platform/mail/mail.constants.ts`): 8 attempts with exponential backoff from 30 s (retries for 63.5 min, so it rides out an SMTP outage of about an hour), failed jobs kept 24 h, since their data holds verification and reset links with live tokens.

Enqueuing never hangs: with Redis down BullMQ's `add()` never settles, so `addJob()` (`src/platform/queue/utils/enqueue.ts`) rejects after `ENQUEUE_TIMEOUT_MS`. That is an injection token, not an env var; its value defaults to 3 s (`DEFAULT_ENQUEUE_TIMEOUT_MS`, `queue.constants.ts`). The timed-out job may still be added once Redis is back, which is why jobs are idempotent and keyed by `jobId`.

Jobs may run more than once: make them idempotent. Job data is plain JSON (ids, not entities or classes).

## Adding a queue

To add a queue `reports`:

1. `src/modules/reports/reports.constants.ts`: `export const REPORTS_QUEUE = 'reports';`. In the feature module: `BullModule.registerQueue({ name: REPORTS_QUEUE })`.
2. The producer: inject `@InjectQueue(REPORTS_QUEUE) queue: Queue<ReportJobData>` and `@Inject(ENQUEUE_TIMEOUT_MS) timeoutMs: number` (import `QueueModule` in the feature module), and add with `addJob(queue, name, data, { jobId }, timeoutMs)` (`#/platform/queue/utils/enqueue`; `ENQUEUE_TIMEOUT_MS` from `#/platform/queue/queue.constants`), never a bare `queue.add()`. A fixed `jobId` makes adding idempotent, also when a timed-out add completes later.
3. The job logic: `ReportJobs implements JobHandler<ReportJobData>` (`#/platform/queue/utils/job-handler`), a plain provider with `handle(job)`. Throw to retry; throw `UnrecoverableError` (bullmq) when retrying cannot help.
4. The worker: `src/modules/reports/reports.processor.ts`, `@Processor(REPORTS_QUEUE) class ReportsProcessor extends WorkerHost` whose `process(job)` returns `this.jobs.handle(job)`. Register it as `workerProvider(ReportsProcessor)`, never as the class itself, so `QUEUE_WORKERS=false` starts no worker.
5. Tests: see [Testing](#testing).

Never queue a job inside a database transaction: queue it after the transaction commits.

## Sending email

`@nestjs/mail`, sent from the `mail` queue, never during the request. Without `SMTP_URL` emails are only logged; in tests the queue runs at once and they land in `mailbox`.

1. Write the email as a provider in `src/modules/<feature>/mails/<name>.mail.ts`:
   ```ts
   @Injectable()
   export class WelcomeMail implements Mailable<{ name: string }> {
     render({ name }: { name: string }) {
       return { subject: 'Welcome', html: html`<p>Hi ${name}</p>` };
     }
   }
   ```
   Always use the `html` tag: it escapes the interpolated values.
2. Register it in the feature module's `providers`, import `MailModule`, and register it as a template once, in the constructor of the provider that sends it: `templates.register('welcome', WelcomeMail)` (`MailTemplates`). The job stores only the key, so the data has to be plain JSON.
3. Inject `MailQueue` and queue it (never inject `Mailer` to send directly):
   ```ts
   await this.mails.send(WelcomeMail, { to: user.email, data: { name: user.name } }, { jobId });
   ```
   `jobId` is optional: a job whose id is still kept in Redis is not added again, so a retried request does not send twice. Build it from what makes the email unique, never from a secret (`linkMailJobId()` in `src/modules/auth/mails/mail-job-id.ts` hashes the link). No `:` in ids.

`MailJobs` sends with one attempt per run; BullMQ retries a transport error, and an unregistered template fails the job for good (`UnrecoverableError`). `MailProcessor` logs each failed attempt as a warning and the final failure as an error, with the job id and template, never the recipient or the data.

`MailQueue.send()` rejects when Redis does not take the job within the enqueue timeout. Decide per endpoint whether the request still succeeds (sign-up and forgot-password log it) or fails (resend-verification answers 500), and document it in OpenAPI (`EMAIL_NOT_QUEUED`).

Working examples: `src/modules/auth/mails/` and `src/modules/auth/handlers/`.

## Testing

- Unit-test the `JobHandler` directly.
- E2e: add `{ name: REPORTS_QUEUE, handler: ReportJobs }` to the app's queues in `test/support/test-app.ts` (`appQueues`); e2e tests then get a `FakeQueue` that runs the real `handle()` at once, in `queues[REPORTS_QUEUE]` (`jobs`, `completed()`, `failed()`). A test can add its own queue with `createTestApp({ queues: [{ name, handler }] })`, and shorten the enqueue timeout with `overrides: [{ provide: ENQUEUE_TIMEOUT_MS, useValue: 50 }]`.
- Smoke: `bun run test:smoke` (`test/redis.smoke-spec.ts`, the `smoke` project in `vitest.config.ts`, defined only when `VITEST_SMOKE=1`, which the script sets) runs the app with real queues and workers on the Redis at `REDIS_URL` (default `redis://localhost:6379`; start it with `bun run db:up`): sign-up email sent by the worker, `jobId` dedupe, retries then failure, SIGTERM finishing the active job. It is opt-in, not part of `test` or `test:e2e`, fails when Redis is not reachable, and uses a random BullMQ prefix whose keys it deletes. Run it after changing queue code.
