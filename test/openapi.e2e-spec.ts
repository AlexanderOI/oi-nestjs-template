import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { API_INFO } from '#/configure-app';
import { createOpenApiDocument } from '#/platform/openapi/openapi';
import { createTestApp } from './support/test-app.js';

const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'options', 'head'];

interface Operation {
  tags?: string[];
  summary?: string;
  security?: Record<string, string[]>[];
  responses: Record<string, { content?: Record<string, { schema?: unknown }> }>;
}
type Paths = Record<string, Record<string, Operation>>;
interface OutlinedOperation {
  tags: string[];
  summary?: string;
  statuses: string[];
  bearer: boolean;
}

// What the plugin does not change: Vitest doesn't run it, `nest build` does,
// so DTO schemas differ between the live document and the committed one.
function outline(
  paths: Paths,
): Record<string, Record<string, OutlinedOperation>> {
  return Object.fromEntries(
    Object.entries(paths)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([path, item]) => [
        path,
        Object.fromEntries(
          Object.entries(item)
            .filter(([method]) => METHODS.includes(method))
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([method, op]) => [
              method,
              {
                tags: op.tags ?? [],
                summary: op.summary,
                statuses: Object.keys(op.responses).sort(),
                bearer: (op.security ?? []).some((s) => 'bearer' in s),
              },
            ]),
        ),
      ]),
  );
}

// The status codes each route really answers (tests/e2e in this folder).
const EXPECTED: Record<string, { statuses: string[]; bearer: boolean }> = {
  'post /auth/sign-up': {
    statuses: ['201', '400', '403', '409', '429'],
    bearer: false,
  },
  'post /auth/sign-in': {
    statuses: ['200', '400', '401', '403', '429'],
    bearer: false,
  },
  'post /auth/refresh': {
    statuses: ['200', '400', '401', '403', '429'],
    bearer: false,
  },
  'post /auth/sign-out': {
    statuses: ['204', '400', '401', '403', '429'],
    bearer: false,
  },
  'post /auth/sign-out-all': { statuses: ['204', '401', '429'], bearer: true },
  'get /auth/me': {
    statuses: ['200', '400', '401', '403', '429'],
    bearer: true,
  },
  'patch /auth/me': {
    statuses: ['200', '400', '401', '409', '429'],
    bearer: true,
  },
  'delete /auth/me': {
    statuses: ['204', '400', '401', '403', '409', '429'],
    bearer: true,
  },
  'put /auth/me/avatar': {
    statuses: ['200', '400', '401', '413', '415', '429'],
    bearer: true,
  },
  'delete /auth/me/avatar': { statuses: ['200', '401', '429'], bearer: true },
  'post /auth/verify-email': { statuses: ['204', '400', '429'], bearer: false },
  'post /auth/verify-email/resend': {
    statuses: ['202', '401', '429', '500'],
    bearer: true,
  },
  'post /auth/forgot-password': {
    statuses: ['202', '400', '429'],
    bearer: false,
  },
  'post /auth/reset-password': {
    statuses: ['204', '400', '429'],
    bearer: false,
  },
  'post /auth/change-password': {
    statuses: ['200', '400', '401', '403', '429'],
    bearer: true,
  },
  'post /auth/change-email': {
    statuses: ['202', '400', '401', '403', '429', '500'],
    bearer: true,
  },
  'post /auth/change-email/confirm': {
    statuses: ['200', '400', '401', '403', '409', '429'],
    bearer: true,
  },
  'post /companies': {
    statuses: ['201', '400', '401', '403', '409', '429'],
    bearer: true,
  },
  'get /companies': {
    statuses: ['200', '400', '401', '403', '429'],
    bearer: true,
  },
  'get /companies/{id}': {
    statuses: ['200', '400', '401', '403', '404', '429'],
    bearer: true,
  },
  'patch /companies/{id}': {
    statuses: ['200', '400', '401', '403', '404', '409', '429'],
    bearer: true,
  },
  'post /companies/{id}/deactivate': {
    statuses: ['200', '400', '401', '403', '404', '429'],
    bearer: true,
  },
  'post /companies/{id}/reactivate': {
    statuses: ['200', '400', '401', '403', '404', '429'],
    bearer: true,
  },
  'get /companies/mine': { statuses: ['200', '401', '429'], bearer: true },
  'get /companies/by-slug/{slug}': {
    statuses: ['200', '401', '404', '429'],
    bearer: true,
  },
  'put /companies/{id}/logo': {
    statuses: ['200', '400', '401', '403', '404', '413', '415', '429'],
    bearer: true,
  },
  'delete /companies/{id}/logo': {
    statuses: ['200', '400', '401', '403', '404', '429'],
    bearer: true,
  },
  'post /companies/{id}/leave': {
    statuses: ['204', '400', '401', '403', '409', '429'],
    bearer: true,
  },
  // The bearer token is optional there (an existing account must send it).
  'post /invitations/accept': {
    statuses: ['200', '400', '401', '403', '409', '429'],
    bearer: true,
  },
  'get /permissions': {
    statuses: ['200', '400', '401', '403', '429'],
    bearer: true,
  },
  'get /roles': {
    statuses: ['200', '400', '401', '403', '429'],
    bearer: true,
  },
  'post /roles': {
    statuses: ['201', '400', '401', '403', '409', '429'],
    bearer: true,
  },
  'get /roles/{id}': {
    statuses: ['200', '400', '401', '403', '404', '429'],
    bearer: true,
  },
  'patch /roles/{id}': {
    statuses: ['200', '400', '401', '403', '404', '409', '429'],
    bearer: true,
  },
  'delete /roles/{id}': {
    statuses: ['204', '400', '401', '403', '404', '429'],
    bearer: true,
  },
  'get /users': {
    statuses: ['200', '400', '401', '403', '429'],
    bearer: true,
  },
  'post /users': {
    statuses: ['201', '400', '401', '403', '409', '429'],
    bearer: true,
  },
  'get /users/invitations': {
    statuses: ['200', '400', '401', '403', '429'],
    bearer: true,
  },
  'delete /users/invitations/{invitationId}': {
    statuses: ['204', '400', '401', '403', '404', '429'],
    bearer: true,
  },
  'post /users/invitations/{invitationId}/resend': {
    statuses: ['200', '400', '401', '403', '404', '409', '429'],
    bearer: true,
  },
  'get /users/{userId}': {
    statuses: ['200', '400', '401', '403', '404', '429'],
    bearer: true,
  },
  'put /users/{userId}/roles': {
    statuses: ['200', '400', '401', '403', '404', '409', '429'],
    bearer: true,
  },
  'post /users/{userId}/deactivate': {
    statuses: ['200', '400', '401', '403', '404', '409', '429'],
    bearer: true,
  },
  'post /users/{userId}/reactivate': {
    statuses: ['200', '400', '401', '403', '404', '429'],
    bearer: true,
  },
  'post /users/{userId}/password-reset': {
    statuses: ['202', '400', '401', '403', '404', '429'],
    bearer: true,
  },
  'get /audit-logs': {
    statuses: ['200', '400', '401', '403', '429'],
    bearer: true,
  },
  'get /audit-logs/actions': {
    statuses: ['200', '400', '401', '403', '429'],
    bearer: true,
  },
  // Served by the app only with STORAGE_DRIVER=local.
  'get /files': { statuses: ['200', '403', '404', '429'], bearer: false },
  'get /public/{key}': { statuses: ['200', '404', '429'], bearer: false },
  'get /health': { statuses: ['200', '503'], bearer: false },
  'get /ready': { statuses: ['200', '503'], bearer: false },
};

describe('OpenAPI document (e2e)', () => {
  let app: INestApplication<App>;
  let close: () => Promise<void>;
  let live: {
    info: { title: string };
    paths: Paths;
    components: {
      schemas: Record<
        string,
        { properties: Record<string, unknown>; required: string[] }
      >;
    };
  };

  beforeAll(async () => {
    ({ app, close } = await createTestApp());
    live = (await request(app.getHttpServer()).get('/docs-json').expect(200))
      .body;
  });

  afterAll(() => close());

  it('is built by the same function the export uses', () => {
    expect(createOpenApiDocument(app, API_INFO)).toEqual(live);
  });

  it('says what the API is', () => {
    expect(live.info.title).not.toBe('API');
    expect(live.info.title).toMatch(/\S/);
  });

  it('documents every route with a tag, a summary and its status codes', () => {
    const operations = Object.entries(outline(live.paths)).flatMap(
      ([path, item]) =>
        Object.entries(item).map(
          ([method, op]) => [`${method} ${path}`, op] as const,
        ),
    );
    const documented = Object.fromEntries(
      operations
        .filter(([key]) => key !== 'get /docs-json')
        .map(([key, { statuses, bearer }]) => [key, { statuses, bearer }]),
    );
    expect(documented).toEqual(EXPECTED);

    for (const [key, { tags, summary }] of operations) {
      const tag = key.includes(' /auth/')
        ? 'auth'
        : key === 'get /docs-json'
          ? 'docs'
          : / \/companies/.test(key)
            ? 'companies'
            : key.includes(' /invitations/')
              ? 'invitations'
              : / \/roles/.test(key)
                ? 'roles'
                : key.endsWith(' /permissions')
                  ? 'permissions'
                  : / \/users/.test(key)
                    ? 'users'
                    : / \/(files|public)\b/.test(key)
                      ? 'files'
                      : key.includes(' /audit-logs')
                      ? 'audit-logs'
                      : 'health';
      expect({ key, tags }).toEqual({ key, tags: [tag] });
      expect(summary, key).toMatch(/\S/);
    }
  });

  it('describes errors with the ErrorResponse body', () => {
    const schema = live.components.schemas.ErrorResponse;
    expect(Object.keys(schema.properties).sort()).toEqual([
      'code',
      'error',
      'message',
      'statusCode',
    ]);
    expect([...schema.required].sort()).toEqual([
      'error',
      'message',
      'statusCode',
    ]);

    for (const [path, item] of Object.entries(live.paths)) {
      if (!/^\/(auth|companies|me|invitations|roles|permissions|users|files|public|audit-logs)\//.test(`${path}/`)) {
        continue;
      }
      for (const op of Object.values(item)) {
        for (const [status, response] of Object.entries(op.responses)) {
          if (Number(status) < 400) continue;
          expect({
            path,
            status,
            schema: response.content?.['application/json']?.schema,
          }).toEqual({
            path,
            status,
            schema: { $ref: '#/components/schemas/ErrorResponse' },
          });
        }
      }
    }
  });

  // The active company travels in a header.
  it('documents the optional X-Company-Id header on /auth/me', () => {
    const committed = JSON.parse(
      readFileSync(
        resolve(import.meta.dirname, '../docs/openapi.json'),
        'utf8',
      ),
    ) as { paths: Paths };
    for (const document of [live, committed]) {
      const op = document.paths['/auth/me'].get as Operation & {
        parameters?: { name: string; in: string; required?: boolean }[];
      };
      expect(op.parameters).toContainEqual(
        expect.objectContaining({
          name: 'X-Company-Id',
          in: 'header',
          required: false,
        }),
      );
    }
  });

  // Renaming happens in the active company, and so do the logo routes and
  // leaving it.
  it('documents the required X-Company-Id header on PATCH /companies/{id}, its logo routes and leave', () => {
    for (const [path, method] of [
      ['/companies/{id}', 'patch'],
      ['/companies/{id}/logo', 'put'],
      ['/companies/{id}/logo', 'delete'],
      ['/companies/{id}/leave', 'post'],
    ] as const) {
      const op = live.paths[path][method] as Operation & {
        parameters?: { name: string; in: string; required?: boolean }[];
      };
      expect(op.parameters, `${method} ${path}`).toContainEqual(
        expect.objectContaining({
          name: 'X-Company-Id',
          in: 'header',
          required: true,
        }),
      );
    }
  });

  // Every roles and users route works in the active company.
  it('documents the required X-Company-Id header on the roles, permissions and users routes', () => {
    for (const [path, method] of [
      ['/permissions', 'get'],
      ['/roles', 'get'],
      ['/roles', 'post'],
      ['/roles/{id}', 'get'],
      ['/roles/{id}', 'patch'],
      ['/roles/{id}', 'delete'],
      ['/users', 'get'],
      ['/users', 'post'],
      ['/users/invitations', 'get'],
      ['/users/invitations/{invitationId}', 'delete'],
      ['/users/invitations/{invitationId}/resend', 'post'],
      ['/users/{userId}', 'get'],
      ['/users/{userId}/roles', 'put'],
      ['/users/{userId}/deactivate', 'post'],
      ['/users/{userId}/reactivate', 'post'],
      ['/users/{userId}/password-reset', 'post'],
      ['/audit-logs', 'get'],
      ['/audit-logs/actions', 'get'],
    ] as const) {
      const op = live.paths[path][method] as Operation & {
        parameters?: { name: string; in: string; required?: boolean }[];
      };
      expect(op.parameters, `${method} ${path}`).toContainEqual(
        expect.objectContaining({
          name: 'X-Company-Id',
          in: 'header',
          required: true,
        }),
      );
    }
  });

  // Every list documents its sort fields and q.
  it('documents sort and q on the paginated lists', () => {
    const committed = JSON.parse(
      readFileSync(
        resolve(import.meta.dirname, '../docs/openapi.json'),
        'utf8',
      ),
    ) as { paths: Paths };
    const sorts = (...fields: string[]) => fields.flatMap((f) => [f, `-${f}`]);

    for (const document of [live, committed]) {
      for (const [path, fields, extra] of [
        ['/companies', sorts('createdAt', 'name'), []],
        ['/users', sorts('createdAt', 'name', 'email'), ['status']],
        ['/users/invitations', sorts('createdAt', 'email'), []],
      ] as const) {
        const op = document.paths[path].get as Operation & {
          parameters: { name: string; in: string; required?: boolean; schema?: { enum?: string[]; default?: string } }[];
        };
        const query = op.parameters.filter((p) => p.in === 'query');
        expect(query.map((p) => p.name).sort(), path).toEqual(
          ['after', 'limit', 'page', 'q', 'sort', ...extra].sort(),
        );
        expect(query.find((p) => p.name === 'sort'), path).toMatchObject({
          required: false,
          schema: { enum: fields, default: '-createdAt' },
        });
      }
    }
  });

  it('documents the filters of the audit log, without q', () => {
    const op = live.paths['/audit-logs'].get as Operation & {
      parameters: { name: string; in: string }[];
    };
    const query = op.parameters.filter((p) => p.in === 'query');

    expect(query.map((p) => p.name).sort()).toEqual(
      ['action', 'after', 'from', 'limit', 'page', 'sort', 'to', 'userId'],
    );
  });

  // Fails when docs/openapi.json is stale: run `bun run openapi:export`.
  it('matches the committed docs/openapi.json', () => {
    const committed = JSON.parse(
      readFileSync(
        resolve(import.meta.dirname, '../docs/openapi.json'),
        'utf8',
      ),
    ) as { paths: Paths };
    expect(outline(committed.paths)).toEqual(outline(live.paths));
  });
});
