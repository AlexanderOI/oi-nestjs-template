export const KiB = 1024;
export const MiB = 1024 * KiB;

export const IMAGE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
];
export const DOCUMENT_TYPES = ['application/pdf'];

export const MAX_IMAGE_SIZE = 5 * MiB;
export const MAX_DOCUMENT_SIZE = 20 * MiB;

export const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

export function formatSize(bytes: number): string {
  if (bytes % MiB === 0) return `${bytes / MiB} MiB`;
  if (bytes % KiB === 0) return `${bytes / KiB} KiB`;

  return `${bytes} bytes`;
}
