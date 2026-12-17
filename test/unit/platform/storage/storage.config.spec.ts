import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { LocalDisk, S3Disk } from '@nestjs/storage';
import {
  type EnvironmentVariables,
  validateEnv,
} from '#/platform/config/env.validation';
import {
  createStorageOptions,
  PRIVATE_DISK,
  PUBLIC_DISK,
} from '#/platform/storage/storage.config';

const base = {
  DATABASE_URL: 'postgres://postgres:postgres@localhost:5432/app',
  JWT_SECRET: 'a'.repeat(32),
  APP_URL: 'http://localhost:5173',
};

const r2 = {
  STORAGE_DRIVER: 's3',
  S3_ENDPOINT: 'https://account123.r2.cloudflarestorage.com',
  S3_PUBLIC_BUCKET: 'app-public',
  S3_PRIVATE_BUCKET: 'app-private',
  S3_PUBLIC_URL: 'https://cdn.example.com',
  AWS_ACCESS_KEY_ID: 'r2-access-key',
  AWS_SECRET_ACCESS_KEY: 'r2-secret-key',
};

// What AppModule does at startup: validate the environment, then build the disks.
const optionsFor = (env: Record<string, string>) =>
  createStorageOptions(
    new ConfigService<EnvironmentVariables, true>(
      validateEnv({ ...base, ...env }) as unknown as Record<string, unknown>,
    ),
  );

describe('createStorageOptions', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'storage-config-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('builds two local disks by default: public with a URL, private with signed URLs', async () => {
    const options = optionsFor({
      STORAGE_ROOT: root,
      STORAGE_SIGNING_KEY: 'k'.repeat(32),
      PORT: '4000',
    });

    expect(options.default).toBe(PRIVATE_DISK);
    const publicDisk = options.disks?.[PUBLIC_DISK] as LocalDisk;
    const privateDisk = options.disks?.[PRIVATE_DISK] as LocalDisk;
    expect(publicDisk).toBeInstanceOf(LocalDisk);
    expect(privateDisk).toBeInstanceOf(LocalDisk);
    expect(publicDisk.root).toBe(join(root, 'public'));
    expect(privateDisk.root).toBe(join(root, 'private'));
    expect(publicDisk.url('avatars/a.png')).toBe(
      'http://localhost:4000/public/avatars/a.png',
    );
    expect(await privateDisk.signedUrl('docs/a.pdf')).toMatch(
      /^http:\/\/localhost:4000\/files\?key=docs%2Fa\.pdf&/,
    );
    expect(() => privateDisk.url('docs/a.pdf')).toThrow();
  });

  it('refuses to start the local driver without STORAGE_SIGNING_KEY', () => {
    expect(() => optionsFor({ STORAGE_ROOT: root })).toThrow(
      /STORAGE_SIGNING_KEY/,
    );
  });

  it('refuses a STORAGE_SIGNING_KEY shorter than 32 characters', () => {
    expect(() =>
      optionsFor({ STORAGE_ROOT: root, STORAGE_SIGNING_KEY: 'short' }),
    ).toThrow(/STORAGE_SIGNING_KEY must be at least 32 characters/);
  });

  it('builds two S3 disks for R2: separate buckets, region auto, the public one behind S3_PUBLIC_URL', async () => {
    const options = optionsFor(r2);

    expect(options.default).toBe(PRIVATE_DISK);
    const publicDisk = options.disks?.[PUBLIC_DISK] as S3Disk;
    const privateDisk = options.disks?.[PRIVATE_DISK] as S3Disk;
    expect(publicDisk).toBeInstanceOf(S3Disk);
    expect(privateDisk).toBeInstanceOf(S3Disk);
    expect(publicDisk.bucket).toBe('app-public');
    expect(privateDisk.bucket).toBe('app-private');
    expect(publicDisk.region).toBe('auto');
    expect(privateDisk.region).toBe('auto');
    expect(publicDisk.url('avatars/a.png')).toBe(
      'https://cdn.example.com/avatars/a.png',
    );
    expect(() => privateDisk.url('docs/a.pdf')).toThrow();

    const signed = new URL(await privateDisk.signedUrl('docs/a.pdf'));
    expect(signed.host).toContain('account123.r2.cloudflarestorage.com');
    expect(signed.href).toContain('app-private');
    expect(signed.searchParams.get('X-Amz-Credential')).toMatch(
      /^r2-access-key\/\d{8}\/auto\/s3\/aws4_request$/,
    );
  });

  it('needs no signing key with S3', () => {
    expect(() => optionsFor(r2)).not.toThrow();
  });

  it.each([
    'S3_ENDPOINT',
    'S3_PUBLIC_BUCKET',
    'S3_PRIVATE_BUCKET',
    'S3_PUBLIC_URL',
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
  ])('refuses to start with STORAGE_DRIVER=s3 and no %s', (name) => {
    const env: Record<string, string> = { ...r2 };
    delete env[name];

    expect(() => optionsFor(env)).toThrow(new RegExp(name));
  });

  it('lists every missing S3 variable at once', () => {
    expect(() => optionsFor({ STORAGE_DRIVER: 's3' })).toThrow(
      /S3_ENDPOINT[\s\S]*S3_PUBLIC_BUCKET[\s\S]*S3_PRIVATE_BUCKET[\s\S]*S3_PUBLIC_URL[\s\S]*AWS_ACCESS_KEY_ID[\s\S]*AWS_SECRET_ACCESS_KEY/,
    );
  });

  it('refuses an unknown STORAGE_DRIVER', () => {
    expect(() => optionsFor({ STORAGE_DRIVER: 'gcs' })).toThrow(
      /STORAGE_DRIVER/,
    );
  });
});
