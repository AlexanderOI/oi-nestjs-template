import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from '#/app.module';
import type { EnvironmentVariables } from '#/config/env.validation';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService<EnvironmentVariables, true>);

  // Without it, behind a proxy every client shares the proxy's IP (and rate limit).
  const trustProxy = config.get('TRUST_PROXY', { infer: true });
  if (trustProxy) {
    app.set(
      'trust proxy',
      /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy,
    );
  }

  await app.listen(config.get('PORT', { infer: true }));
}
await bootstrap();
