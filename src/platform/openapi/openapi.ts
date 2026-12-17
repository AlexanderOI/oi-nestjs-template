import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  type OpenAPIObject,
  SwaggerModule,
} from '@nestjs/swagger';
import type { EnvironmentVariables } from '#/platform/config/env.validation';

export interface OpenApiInfo {
  title: string;
  description: string;
  version: string;
  cookieAuth?: { name: string; description: string }[];
}

export function isOpenApiEnabled({
  NODE_ENV,
  SWAGGER_ENABLED,
}: Pick<EnvironmentVariables, 'NODE_ENV' | 'SWAGGER_ENABLED'>) {
  return NODE_ENV !== 'production' || SWAGGER_ENABLED;
}

// Served at /docs-json and written to docs/openapi.json by
// scripts/openapi-export.ts: one builder, so they cannot diverge. setup() serves
// the document outside Nest's router, so it lists its own route.
export function createOpenApiDocument(
  app: INestApplication,
  info: OpenApiInfo,
): OpenAPIObject {
  const builder = new DocumentBuilder()
    .setTitle(info.title)
    .setDescription(info.description)
    .setVersion(info.version)
    .addBearerAuth();

  for (const { name, description } of info.cookieAuth ?? []) {
    builder.addCookieAuth(
      name,
      { type: 'apiKey', in: 'cookie', name, description },
      name,
    );
  }

  const config = builder.build();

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

export function setupOpenApi(app: INestApplication, info: OpenApiInfo) {
  SwaggerModule.setup('docs', app, () => createOpenApiDocument(app, info), {
    jsonDocumentUrl: 'docs-json',
  });
}
