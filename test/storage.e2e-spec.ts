import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp, TEST_API_URL } from './support/test-app.js';

type TestApp = Awaited<ReturnType<typeof createTestApp>>;

const PDF = Buffer.from('%PDF-1.7\n% a test document\n%%EOF\n');
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d494844520000000100000001',
  'hex',
);
const NOT_FOUND = { statusCode: 404, error: 'Not Found', message: 'Not Found' };

// The path and query of a URL the disk built, to call the app with supertest.
const pathOf = (url: string) => {
  const { pathname, search } = new URL(url);
  return `${pathname}${search}`;
};

// frontend-readiness T3 (S12): with the local driver the app serves the disks
// itself: GET /files (private, signed URLs) and GET /public/* (public).
describe('Files routes, local driver (e2e)', () => {
  let app: INestApplication<App>;
  let storage: TestApp['storage'];
  let close: () => Promise<void>;

  beforeAll(async () => {
    ({ app, storage, close } = await createTestApp());
  });

  afterAll(() => close());

  const get = (path: string) => request(app.getHttpServer()).get(path);

  it('serves a private file through its signed URL, without a token', async () => {
    await storage.private.put('documents/a.pdf', PDF, {
      contentType: 'application/pdf',
    });
    const url = await storage.private.signedUrl('documents/a.pdf', {
      filename: 'report.pdf',
    });
    expect(url.startsWith(`${TEST_API_URL}/files?`)).toBe(true);

    const res = await get(pathOf(url))
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);

    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toContain('report.pdf');
    expect(res.body).toEqual(PDF);
  });

  it('refuses a tampered or missing signature with 403', async () => {
    await storage.private.put('documents/b.pdf', PDF);
    const url = new URL(await storage.private.signedUrl('documents/b.pdf'));
    url.searchParams.set('key', 'documents/other.pdf');

    expect((await get(pathOf(url.href)).expect(403)).body).toEqual({
      statusCode: 403,
      error: 'Forbidden',
      message: 'Invalid signed URL',
    });
    expect((await get('/files?key=documents/b.pdf').expect(403)).body).toEqual({
      statusCode: 403,
      error: 'Forbidden',
      message: 'Invalid signed URL',
    });
  });

  it('serves a public file at its URL, without a token', async () => {
    await storage.public.put('logos/a.png', PNG);

    const res = await get(pathOf(storage.public.url('logos/a.png'))).expect(
      200,
    );

    expect(res.headers['content-type']).toBe('image/png');
    expect(res.body).toEqual(PNG);
  });

  it('answers 404 for a public key that holds no file', async () => {
    expect((await get('/public/logos/missing.png').expect(404)).body).toEqual(
      NOT_FOUND,
    );
  });

  it('never serves a private file at the public route', async () => {
    await storage.private.put('documents/c.pdf', PDF);

    await get('/public/documents/c.pdf').expect(404);
  });

  it.each([
    '/public/..%2fdocuments%2fc.pdf',
    '/public/%2e%2e/documents/c.pdf',
    '/public/..%5cdocuments%5cc.pdf',
    '/public/.nest-storage/meta',
  ])('never escapes the public disk: %s answers 404', async (path) => {
    await storage.private.put('documents/c.pdf', PDF);

    await get(path).expect(404);
  });

  it('lets a frontend on another origin embed public and signed files', async () => {
    await storage.public.put('logos/b.png', PNG);
    await storage.private.put('documents/d.pdf', PDF);
    const signed = await storage.private.signedUrl('documents/d.pdf');

    const publicFile = await get('/public/logos/b.png').expect(200);
    const privateFile = await get(pathOf(signed)).expect(200);

    expect(publicFile.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(privateFile.headers['cross-origin-resource-policy']).toBe('cross-origin');
  });

  it('refuses an expired signed URL with 403', async () => {
    await storage.private.put('documents/e.pdf', PDF);
    const url = await storage.private.signedUrl('documents/e.pdf', {
      expiresIn: '1s',
    });

    await new Promise((resolve) => setTimeout(resolve, 2100));

    const res = await get(pathOf(url)).expect(403);
    expect(res.body.message).toBe('The signed URL has expired');
  });
});

// With R2 the buckets and the CDN serve the files: both routes answer 404.
describe('Files routes, s3 driver (e2e)', () => {
  const S3_ENV: Record<string, string> = {
    STORAGE_DRIVER: 's3',
    S3_ENDPOINT: 'https://account123.r2.cloudflarestorage.com',
    S3_PUBLIC_BUCKET: 'app-public',
    S3_PRIVATE_BUCKET: 'app-private',
    S3_PUBLIC_URL: 'https://cdn.example.com',
    AWS_ACCESS_KEY_ID: 'r2-access-key',
    AWS_SECRET_ACCESS_KEY: 'r2-secret-key',
  };
  const previous: Record<string, string | undefined> = {};
  let app: INestApplication<App>;
  let storage: TestApp['storage'];
  let close: () => Promise<void>;

  // AppModule validates the environment on import: import it again after
  // setting the variables.
  beforeAll(async () => {
    for (const [name, value] of Object.entries(S3_ENV)) {
      previous[name] = process.env[name];
      process.env[name] = value;
    }
    vi.resetModules();
    const testApp = await import('./support/test-app.js');
    ({ app, storage, close } = await testApp.createTestApp());
  });

  afterAll(async () => {
    await close();
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  const get = (path: string) => request(app.getHttpServer()).get(path);

  it('answers 404 on GET /public/*, even for a stored key', async () => {
    await storage.public.put('avatars/a.png', PNG);

    expect((await get('/public/avatars/a.png').expect(404)).body).toEqual(
      NOT_FOUND,
    );
  });

  it('answers 404 on GET /files, even for a valid signed URL', async () => {
    await storage.private.put('documents/a.pdf', PDF);
    const url = await storage.private.signedUrl('documents/a.pdf');

    expect((await get(pathOf(url)).expect(404)).body).toEqual(NOT_FOUND);
  });
});
