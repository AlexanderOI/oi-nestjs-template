import { createHash } from 'node:crypto';

// The same link queued twice is one email; a new token is a new id. Hashed so
// the token stays out of Redis keys (and BullMQ ids cannot contain ':').
export function linkMailJobId(template: string, url: string) {
  const hash = createHash('sha256').update(url).digest('hex').slice(0, 32);
  return `${template}-${hash}`;
}
