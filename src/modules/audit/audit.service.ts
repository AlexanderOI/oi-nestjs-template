import { isDeepStrictEqual } from 'node:util';
import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { Transaction } from '#/database';
import {
  AUDIT_DESCRIPTIONS,
  type AuditAction,
} from '#/modules/audit/audit-actions';
import { AUDIT_RECORD_EVENT } from '#/modules/audit/audit.listener';
import {
  AuditRepository,
  type DeletedAccount,
  type NewAuditLog,
} from '#/modules/audit/audit.repository';
import { snapshot } from '#/modules/audit/utils/snapshot';

export interface AuditRecord {
  action: AuditAction;
  userId: string;
  companyId: string | null;
  entityId: string | null;
  before?: unknown;
  after?: unknown;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(
    private readonly events: EventEmitter2,
    private readonly auditRepository: AuditRepository,
  ) {}

  // Never throws nor waits: auditing must not affect the action it records.
  // Call it only after the action's transaction has committed.
  record(data: AuditRecord): void {
    const createdAt = new Date();

    try {
      const { action, userId, companyId, entityId } = data;
      const before = snapshot(data.before);
      const after = snapshot(data.after);
      if (before !== null && isDeepStrictEqual(before, after)) return;

      const entry: NewAuditLog = {
        action,
        description: AUDIT_DESCRIPTIONS[action],
        userId,
        companyId,
        entityId,
        before,
        after,
        createdAt,
      };
      this.events.emit(AUDIT_RECORD_EVENT, entry);
    } catch (error) {
      this.logger.error(
        `Audit record ${data.action} was not saved: ${(error as Error)?.name}`,
      );
    }
  }

  // For an account being deleted, in the deletion's transaction: unlike a
  // record, it must not be lost.
  forgetEmails(account: DeletedAccount, tx: Transaction): Promise<void> {
    return this.auditRepository.forgetEmails(account, tx);
  }
}
