import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import type { EnvironmentVariables } from '#/platform/config/env.validation';
import { isOpenApiEnabled, setupOpenApi } from '#/platform/openapi/openapi';

// Call it before app.init() / app.listen(). Without TRUST_PROXY, behind a proxy
// every client shares the proxy's IP (and rate limit). Idle keep-alive
// connections outlive a load balancer's (AWS ALB: 60 s), or it reuses a closed
// one and answers 502.
export function configureApp(app: NestExpressApplication) {
  const config = app.get(ConfigService<EnvironmentVariables, true>);

  const trustProxy = config.get('TRUST_PROXY', { infer: true });

  if (trustProxy) {
    app.set(
      'trust proxy',
      /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy,
    );
  }

  app.use(helmet());

  const origins = config.get('CORS_ORIGINS', { infer: true });

  if (origins.length > 0) {
    app.enableCors({ origin: origins, credentials: true });
  }

  if (
    isOpenApiEnabled({
      NODE_ENV: config.get('NODE_ENV', { infer: true }),
      SWAGGER_ENABLED: config.get('SWAGGER_ENABLED', { infer: true }),
    })
  ) {
    setupOpenApi(app);
  }

  app.enableShutdownHooks();

  const server = app.getHttpServer();
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  return app;
}
