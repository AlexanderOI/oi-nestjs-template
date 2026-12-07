import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { EnvironmentVariables } from '#/config/env.validation';

/** Served everywhere but production, where SWAGGER_ENABLED=true turns it on. */
export function isOpenApiEnabled({
  NODE_ENV,
  SWAGGER_ENABLED,
}: Pick<EnvironmentVariables, 'NODE_ENV' | 'SWAGGER_ENABLED'>) {
  return NODE_ENV !== 'production' || SWAGGER_ENABLED;
}

/**
 * Swagger UI at /docs and the OpenAPI document at /docs-json. Both are served
 * outside Nest's router, so the global guards (authentication, throttling)
 * don't apply to them.
 */
export function setupOpenApi(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('API')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const documentFactory = () => {
    const document = SwaggerModule.createDocument(app, config);
    // setup() serves the document outside Nest's router: list its own route.
    document.paths['/docs-json'] = {
      get: {
        summary: 'This OpenAPI document',
        responses: { '200': { description: 'The OpenAPI document' } },
      },
    };
    return document;
  };
  SwaggerModule.setup('docs', app, documentFactory, {
    jsonDocumentUrl: 'docs-json',
  });
}
