import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { HealthIndicatorService } from '@nestjs/terminus';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DATABASE_PING_TIMEOUT_MS } from '#/platform/health/health.constants';
import { withTimeout } from '#/platform/utils/with-timeout';

@Injectable()
export class DatabaseHealthIndicator {
  private readonly logger = new Logger(DatabaseHealthIndicator.name);

  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
    private readonly healthIndicatorService: HealthIndicatorService,
    @Inject(DATABASE_PING_TIMEOUT_MS) private readonly timeoutMs: number,
  ) {}

  async ping() {
    const check = this.healthIndicatorService.check('database');

    try {
      await withTimeout(
        this.db.execute(sql`select 1`),
        this.timeoutMs,
        `No answer within ${this.timeoutMs} ms`,
      );
      return check.up();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Database ping failed: ${message}`,
        error instanceof Error ? error.stack : undefined,
      );

      return check.down({ message });
    }
  }
}
