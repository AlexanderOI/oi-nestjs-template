import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  AuditRepository,
  type NewAuditLog,
} from '#/modules/audit/audit.repository';
import { withTimeout } from '#/platform/utils/with-timeout';

export const AUDIT_RECORD_EVENT = 'audit.record';

const DRAIN_TIMEOUT_MS = 5_000;

@Injectable()
export class AuditListener implements OnApplicationShutdown {
  private readonly logger = new Logger(AuditListener.name);
  private readonly pending = new Set<Promise<void>>();

  constructor(private readonly auditRepository: AuditRepository) {}

  @OnEvent(AUDIT_RECORD_EVENT)
  handle(entry: NewAuditLog): void {
    const write = this.write(entry).finally(() => this.pending.delete(write));
    this.pending.add(write);
  }

  async settled(): Promise<void> {
    while (this.pending.size > 0) await Promise.all(this.pending);
  }

  // The last hook that still has the database: the HTTP server is closed, so
  // every request has finished, and the global DrizzleModule closes its pool
  // in this same hook, after the other modules.
  async onApplicationShutdown(): Promise<void> {
    await withTimeout(
      this.settled(),
      DRAIN_TIMEOUT_MS,
      'audit drain timed out',
    ).catch(() =>
      this.logger.warn(
        `Shutting down with ${this.pending.size} audit records not saved`,
      ),
    );
  }

  // The log tells which record was lost, never its data: a query error's message
  // carries its parameters, the recorded data included.
  private async write(entry: NewAuditLog): Promise<void> {
    try {
      await this.auditRepository.insert(entry);
    } catch (error) {
      const { name, cause } = error as Error & { cause?: { code?: string } };
      const { action, userId, companyId, entityId, createdAt } = entry;

      this.logger.error(
        `Audit record ${action} was not saved: ${name} ${cause?.code ?? ''}`,
        { userId, companyId, entityId, createdAt },
      );
    }
  }
}
