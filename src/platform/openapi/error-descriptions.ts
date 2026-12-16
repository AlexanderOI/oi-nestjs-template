export const VALIDATION_FAILED =
  'Invalid body, or a field it does not declare: `message` lists the problems';

export const NO_TOKEN =
  'Missing, invalid or expired access token (`code: missing_credentials` when there is none)';

export const GLOBAL_LIMIT =
  'Too many requests: THROTTLE_LIMIT per minute (default 100)';

export const INVALID_PAGINATION =
  'Invalid `limit`, `after` or `page`, or both `page` and `after` (`code: pagination_conflict`)';

export const EMAIL_NOT_QUEUED = 'The email could not be queued';

export const tooManyRequests = (limit: number, per: 'minute' | 'hour') =>
  `Too many requests: ${limit} per ${per}`;
