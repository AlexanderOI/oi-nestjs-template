import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

/**
 * Request limits for every route: THROTTLE_LIMIT requests per minute (100 by
 * default), counted per signed-in user, or per IP for anonymous callers.
 * Routes tighten it with `@Throttle()` or opt out with `@SkipThrottle()`.
 *
 * Import it after AuthModule: global guards run in module order, so the
 * authentication guard has already set `request.user` when this one counts.
 * Counters live in memory, per instance: use a shared store (Redis) before
 * running more than one.
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        throttlers: [
          {
            name: 'default',
            ttl: 60_000,
            limit: Number(config.get('THROTTLE_LIMIT') ?? 100),
          },
        ],
        getTracker: (req: { user?: { id: string } | null; ip?: string }) =>
          req.user ? `user:${req.user.id}` : `ip:${req.ip}`,
      }),
    }),
  ],
  providers: [
    // Registered by class so tests can replace it (an APP_GUARD with
    // useClass can't be overridden).
    ThrottlerGuard,
    { provide: APP_GUARD, useExisting: ThrottlerGuard },
  ],
})
export class RateLimitModule {}
