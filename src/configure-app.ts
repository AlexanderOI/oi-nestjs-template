import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import type { EnvironmentVariables } from '#/config/env.validation';
import { isOpenApiEnabled, setupOpenApi } from '#/openapi/openapi';

/**
 * Everything the app needs besides its modules. `main.ts` and the e2e tests
 * (`test/support/test-app.ts`) both call it, so tests see the same app.
 * Call it before `app.init()` / `app.listen()`.
 */
export function configureApp(app: NestExpressApplication) {
  const config = app.get(ConfigService<EnvironmentVariables, true>);

  // Without it, behind a proxy every client shares the proxy's IP (and rate limit).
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

  // SIGTERM runs the shutdown hooks: pending emails are sent, connections close.
  app.enableShutdownHooks();

  // Idle keep-alive connections outlive a load balancer's (AWS ALB: 60 s),
  // or it reuses a closed one and answers 502.
  const server = app.getHttpServer();
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  return app;
}
