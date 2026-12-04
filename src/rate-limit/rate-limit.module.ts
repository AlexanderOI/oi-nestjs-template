import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        throttlers: [
          {
            name: 'default',
            ttl: 60_000,
            limit: config.getOrThrow<number>('THROTTLE_LIMIT'),
          },
        ],
        getTracker: (req: { user?: { id: string } | null; ip?: string }) =>
          req.user ? `user:${req.user.id}` : `ip:${req.ip}`,
      }),
    }),
  ],
  providers: [
    // useExisting so tests can override ThrottlerGuard.
    ThrottlerGuard,
    { provide: APP_GUARD, useExisting: ThrottlerGuard },
  ],
})
export class RateLimitModule {}
