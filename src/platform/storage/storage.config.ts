import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { LocalDisk, S3Disk, type StorageModuleOptions } from '@nestjs/storage';
import type { EnvironmentVariables } from '#/platform/config/env.validation';

export const PUBLIC_DISK = 'public';
export const PRIVATE_DISK = 'private';

export type DiskName = typeof PUBLIC_DISK | typeof PRIVATE_DISK;

type Config = ConfigService<EnvironmentVariables, true>;

/**
 * Two disks, so nothing becomes public by mistake: `public` (permanent URLs,
 * through the CDN in production) and `private`, the default (only signed URLs
 * that expire). With the local driver the app itself serves both, on
 * http://localhost:PORT (FilesController); with s3 they are two buckets.
 */
export function createStorageOptions(config: Config): StorageModuleOptions {
  const disks =
    config.get('STORAGE_DRIVER', { infer: true }) === 's3'
      ? s3Disks(config)
      : localDisks(config);

  return { default: PRIVATE_DISK, disks };
}

function localDisks(config: Config) {
  const root = config.get('STORAGE_ROOT', { infer: true });
  const signingKey = config.get('STORAGE_SIGNING_KEY', { infer: true });
  const apiUrl = `http://localhost:${config.get('PORT', { infer: true })}`;

  if (!signingKey) {
    throw new Error(
      'STORAGE_SIGNING_KEY is required with STORAGE_DRIVER=local: at least 32 characters, it signs the private files URLs',
    );
  }

  return {
    [PUBLIC_DISK]: new LocalDisk({
      root: join(root, PUBLIC_DISK),
      publicUrl: `${apiUrl}/public`,
    }),
    [PRIVATE_DISK]: new LocalDisk({
      root: join(root, PRIVATE_DISK),
      signedUrls: { baseUrl: `${apiUrl}/files`, keys: [signingKey] },
    }),
  };
}

function s3Disks(config: Config) {
  const shared = {
    endpoint: config.get('S3_ENDPOINT', { infer: true }),
    region: config.get('S3_REGION', { infer: true }),
    credentials: {
      accessKeyId: config.get('AWS_ACCESS_KEY_ID', { infer: true }) ?? '',
      secretAccessKey:
        config.get('AWS_SECRET_ACCESS_KEY', { infer: true }) ?? '',
    },
  };

  return {
    [PUBLIC_DISK]: new S3Disk({
      ...shared,
      bucket: config.get('S3_PUBLIC_BUCKET', { infer: true }) ?? '',
      publicUrl: config.get('S3_PUBLIC_URL', { infer: true }),
    }),
    [PRIVATE_DISK]: new S3Disk({
      ...shared,
      bucket: config.get('S3_PRIVATE_BUCKET', { infer: true }) ?? '',
    }),
  };
}
