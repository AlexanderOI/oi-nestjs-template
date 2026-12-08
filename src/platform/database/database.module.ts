import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DrizzleModule } from '@nestjs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { EnvironmentVariables } from '#/platform/config/env.validation';
import { relations } from '#/platform/database/relations';

@Module({
  imports: [
    DrizzleModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>) => ({
        drizzle,
        connection: {
          connectionString: config.get('DATABASE_URL', { infer: true }),
        },
        relations,
      }),
    }),
  ],
})
export class DatabaseModule {}
