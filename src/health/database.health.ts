import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { HealthIndicatorService } from '@nestjs/terminus';
import { sql } from 'drizzle-orm';
import type { Database } from '#/database/database';

@Injectable()
export class DatabaseHealthIndicator {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly indicator: HealthIndicatorService,
  ) {}

  async ping() {
    const check = this.indicator.check('database');
    try {
      await this.db.execute(sql`select 1`);
      return check.up();
    } catch {
      return check.down();
    }
  }
}
