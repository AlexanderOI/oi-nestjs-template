import { createHash } from 'node:crypto';

/**
 * The id of the job that emails a link: the template and a hash of the URL.
 * The same link queued twice (a retried enqueue) is one email; a new request
 * makes a new token, so a new id and a new email. The token itself stays out
 * of Redis keys, and BullMQ ids cannot contain ':'.
 */
export function linkMailJobId(template: string, url: string) {
  const hash = createHash('sha256').update(url).digest('hex').slice(0, 32);
  return `${template}-${hash}`;
}
