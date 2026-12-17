import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from '#/app.module';
import type { EnvironmentVariables } from '#/platform/config/env.validation';
import { APP_OPTIONS, configureApp } from '#/configure-app';
import { createLogger } from '#/platform/logger/logger';

// The logger exists before ConfigService does, hence process.env here.
async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    ...APP_OPTIONS,
    logger: createLogger(
      process.env.NODE_ENV === 'production' ? 'production' : 'development',
    ),
  });

  configureApp(app);

  const config = app.get(ConfigService<EnvironmentVariables, true>);
  await app.listen(config.get('PORT', { infer: true }));
}

await bootstrap();
