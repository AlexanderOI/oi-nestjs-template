import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { HealthIndicatorService } from '@nestjs/terminus';
import { sql } from 'drizzle-orm';
import type { Database } from '#/database/database';

/** How long /ready waits for the database before answering it is down. */
export const DATABASE_PING_TIMEOUT_MS = Symbol('DATABASE_PING_TIMEOUT_MS');
export const DEFAULT_DATABASE_PING_TIMEOUT_MS = 3000;

@Injectable()
export class DatabaseHealthIndicator {
  private readonly logger = new Logger(DatabaseHealthIndicator.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly indicator: HealthIndicatorService,
    @Inject(DATABASE_PING_TIMEOUT_MS) private readonly timeoutMs: number,
  ) {}

  async ping() {
    const check = this.indicator.check('database');
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`No answer within ${this.timeoutMs} ms`)),
        this.timeoutMs,
      );
    });
    try {
      // A hung database must answer "down", not hang the probe.
      await Promise.race([this.db.execute(sql`select 1`), timeout]);
      return check.up();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Database ping failed: ${message}`,
        error instanceof Error ? error.stack : undefined,
      );
      return check.down({ message });
    } finally {
      clearTimeout(timer);
    }
  }
}
