import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { DatabaseHealthIndicator } from '#/health/database.health';
import { HealthController } from '#/health/health.controller';

@Module({
  // On SIGTERM the probes answer 503 this long before Nest closes, so the
  // load balancer stops routing traffic first.
  imports: [TerminusModule.forRoot({ gracefulShutdownTimeoutMs: 1000 })],
  controllers: [HealthController],
  providers: [DatabaseHealthIndicator],
})
export class HealthModule {}
