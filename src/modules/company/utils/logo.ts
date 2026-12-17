import { IMAGE_TYPES, MiB } from '#/platform/storage/file-types';

export const LOGO_FIELD = 'logo';
export const LOGO_FOLDER = 'logos';
export const LOGO_TYPES = IMAGE_TYPES.filter((type) => type !== 'image/avif');
export const MAX_LOGO_SIZE = 2 * MiB;
