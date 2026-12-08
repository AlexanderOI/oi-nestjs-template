import { type DynamicModule, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DrizzleModule } from '@nestjs/drizzle';
import type { AnyRelations } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { EnvironmentVariables } from '#/platform/config/env.validation';

// The relations come from the app (src/database.ts): platform knows no tables.
@Module({})
export class DatabaseModule {
  static forRoot(relations: AnyRelations): DynamicModule {
    return {
      module: DatabaseModule,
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
    };
  }
}
