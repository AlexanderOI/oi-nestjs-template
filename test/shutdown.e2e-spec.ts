import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './support/test-app.js';

// The environment is validated when AppModule is imported, so the variable
// has to be set before the imports: vi.hoisted runs first.
const previous = vi.hoisted(() => {
  const value = process.env.SHUTDOWN_DELAY_MS;
  process.env.SHUTDOWN_DELAY_MS = '500';
  return value;
});

describe('Graceful shutdown with SHUTDOWN_DELAY_MS (e2e)', () => {
  let app: INestApplication<App>;
  let close: () => Promise<void>;

  beforeAll(async () => {
    ({ app, close } = await createTestApp());
  });

  afterAll(async () => {
    await close();
    if (previous === undefined) delete process.env.SHUTDOWN_DELAY_MS;
    else process.env.SHUTDOWN_DELAY_MS = previous;
  });

  it('answers the probes 503 while it waits after SIGTERM', async () => {
    const server = app.getHttpServer();
    await request(server).get('/ready').expect(200);

    const started = Date.now();
    // The runtime close(signal?) accepts a signal; INestApplication's type does not.
    const closeWithSignal = app.close as (signal?: string) => Promise<void>;
    const closing = closeWithSignal.call(app, 'SIGTERM');
    // Let Nest reach Terminus's beforeApplicationShutdown hook.
    await new Promise((resolve) => setTimeout(resolve, 100));

    const ready = await request(server).get('/ready').expect(503);
    expect(ready.body).toMatchObject({ status: 'shutting_down' });
    const live = await request(server).get('/health').expect(503);
    expect(live.body).toMatchObject({ status: 'shutting_down' });

    await closing;
    expect(Date.now() - started).toBeGreaterThanOrEqual(450);
  });
});
