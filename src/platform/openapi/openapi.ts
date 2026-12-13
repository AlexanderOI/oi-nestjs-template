import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  type OpenAPIObject,
  SwaggerModule,
} from '@nestjs/swagger';
import type { EnvironmentVariables } from '#/platform/config/env.validation';

export function isOpenApiEnabled({
  NODE_ENV,
  SWAGGER_ENABLED,
}: Pick<EnvironmentVariables, 'NODE_ENV' | 'SWAGGER_ENABLED'>) {
  return NODE_ENV !== 'production' || SWAGGER_ENABLED;
}

// Served at /docs-json and written to docs/openapi.json by
// scripts/openapi-export.ts: one builder, so they cannot diverge. setup() serves
// the document outside Nest's router, so it lists its own route.
export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Nest template API')
    .setDescription(
      [
        'Accounts and authentication (sign-up, sign-in, JWT access and refresh tokens, email verification, password reset) and health checks.',
        '',
        'Every route requires a bearer access token (`Authorization: Bearer <accessToken>`) unless it shows no lock. Errors share one body, `ErrorResponse`; `code`, when present, is stable for clients to branch on.',
      ].join('\n'),
    )
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, config);
  document.paths['/docs-json'] = {
    get: {
      tags: ['docs'],
      summary: 'This OpenAPI document',
      responses: { '200': { description: 'The OpenAPI document' } },
    },
  };

  return document;
}

// Sorted keys, so regenerating gives reviewable diffs.
export function serializeOpenApiDocument(document: OpenAPIObject): string {
  return `${JSON.stringify(sortKeys(document), null, 2)}\n`;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== 'object') return value;

  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
  );
}

export function setupOpenApi(app: INestApplication) {
  SwaggerModule.setup('docs', app, () => createOpenApiDocument(app), {
    jsonDocumentUrl: 'docs-json',
  });
}
