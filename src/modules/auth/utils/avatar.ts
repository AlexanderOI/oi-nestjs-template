import { IMAGE_TYPES, MiB } from '#/platform/storage/file-types';

export const AVATAR_FIELD = 'avatar';
export const AVATAR_FOLDER = 'avatars';
export const AVATAR_TYPES = IMAGE_TYPES.filter((type) => type !== 'image/avif');
export const MAX_AVATAR_SIZE = 2 * MiB;
