import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DrizzleModule } from '@nestjs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';
import { relations } from '#/database/relations';

/**
 * Registra la conexión a PostgreSQL. Cualquier provider la recibe con
 * `@InjectDrizzle() private readonly db: Database`.
 * El pool se cierra solo al apagar la app (`app.close()` / SIGTERM).
 */
@Module({
  imports: [
    DrizzleModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        drizzle,
        connection: { connectionString: config.getOrThrow<string>('DATABASE_URL') },
        relations,
      }),
    }),
  ],
})
export class DatabaseModule {}
