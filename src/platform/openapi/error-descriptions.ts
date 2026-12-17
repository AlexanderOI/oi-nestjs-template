import { formatSize } from '#/platform/storage/file-types';

export const VALIDATION_FAILED =
  'Invalid body, or a field it does not declare: `message` lists the problems';

export const NO_TOKEN =
  'Missing, invalid or expired access token (`code: missing_credentials` when there is none)';

export const GLOBAL_LIMIT =
  'Too many requests: THROTTLE_LIMIT per minute (default 100)';

export const INVALID_PAGINATION =
  'Invalid `limit`, `after`, `page`, `sort` or `q`, both `page` and `after` (`code: pagination_conflict`), or an `after` that is not an item of the list (`code: invalid_cursor`)';

export const EMAIL_NOT_QUEUED = 'The email could not be queued';

export const fileRequired = (field: string) =>
  `No file in the \`${field}\` field (\`code: file_required\`)`;

export const fileTooLarge = (maxSize: number) =>
  `The file is over ${formatSize(maxSize)} (\`code: file_too_large\`); nothing is stored`;

export const unsupportedFileType = (contentTypes: string[]) =>
  `The file is not ${contentTypes.join(', ')}, as detected from its bytes (\`code: unsupported_file_type\`); nothing is stored`;

export const tooManyRequests = (limit: number, per: 'minute' | 'hour') =>
  `Too many requests: ${limit} per ${per}`;
