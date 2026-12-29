import type { INestApplicationContext } from '@nestjs/common';
import { AuditListener } from '#/modules/audit/audit.listener';

/**
 * Resolves once every audit record made so far is written (or has failed):
 * records are inserted after the response, so await it before reading them.
 */
export const auditSettled = (app: Pick<INestApplicationContext, 'get'>) =>
  app.get(AuditListener, { strict: false }).settled();
