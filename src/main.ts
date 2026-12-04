import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from '#/app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Behind a proxy or load balancer, req.ip is the proxy's address unless
  // Express trusts it, and every client would share one rate limit.
  // TRUST_PROXY: the number of proxies in front (e.g. 1), or their addresses.
  const trustProxy = process.env.TRUST_PROXY;
  if (trustProxy) {
    app.set(
      'trust proxy',
      /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy,
    );
  }

  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
