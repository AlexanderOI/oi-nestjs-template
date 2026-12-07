import { ConsoleLogger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from '#/app.module';
import type { EnvironmentVariables } from '#/config/env.validation';
import { configureApp } from '#/configure-app';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // JSON lines on stdout; `redact` masks these keys in logged objects.
    // The logger exists before ConfigService does, hence process.env here.
    logger: new ConsoleLogger({
      json: process.env.NODE_ENV === 'production',
      logLevels: ['log', 'warn', 'error', 'fatal'],
      redact: ['password', 'authorization', 'refreshToken', 'token'],
    }),
  });
  configureApp(app);

  const config = app.get(ConfigService<EnvironmentVariables, true>);
  await app.listen(config.get('PORT', { infer: true }));
}
await bootstrap();
