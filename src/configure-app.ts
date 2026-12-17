import type { NestApplicationOptions } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { REFRESH_COOKIE } from '#/modules/auth/utils/refresh-cookie';
import type { EnvironmentVariables } from '#/platform/config/env.validation';
import {
  isOpenApiEnabled,
  type OpenApiInfo,
  setupOpenApi,
} from '#/platform/openapi/openapi';

export const API_INFO: OpenApiInfo = {
  title: 'Nest template API',
  description: [
    'Accounts and authentication (sign-up, sign-in, JWT access and refresh tokens, email verification, password reset) and health checks.',
    '',
    'Every route requires a bearer access token (`Authorization: Bearer <accessToken>`) unless it shows no lock. Errors share one body, `ErrorResponse`; `code`, when present, is stable for clients to branch on. Request bodies are JSON, except the multipart uploads.',
    '',
    'The refresh token travels in the httpOnly `refresh_token` cookie (Path `/auth`): browsers send requests with `credentials: "include"`. Clients without cookies send `X-Auth-Transport: body` and get `refreshToken` in the body instead.',
  ].join('\n'),
  version: '1.0',
  cookieAuth: [
    {
      name: REFRESH_COOKIE,
      description:
        'The refresh token, set by sign-in, refresh, change-password, change-email/confirm and invitations/accept',
    },
  ],
};

// Create the app with them: Nest would otherwise also parse urlencoded bodies,
// which a cross-site HTML form can send with no CORS preflight. configureApp()
// registers the JSON parser alone; multipart uploads parse their own bodies.
export const APP_OPTIONS = {
  bodyParser: false,
} as const satisfies NestApplicationOptions;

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
  app.use(cookieParser());
  app.useBodyParser('json');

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
    setupOpenApi(app, API_INFO);
  }

  app.enableShutdownHooks();

  const server = app.getHttpServer();
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  return app;
}
