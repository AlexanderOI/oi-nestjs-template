import {
  isOpenApiEnabled,
  serializeOpenApiDocument,
} from '#/platform/openapi/openapi';

describe('isOpenApiEnabled', () => {
  it.each([
    ['development', false, true],
    ['test', false, true],
    ['production', false, false],
    ['production', true, true],
  ] as const)(
    'NODE_ENV=%s, SWAGGER_ENABLED=%s: %s',
    (NODE_ENV, SWAGGER_ENABLED, expected) => {
      expect(isOpenApiEnabled({ NODE_ENV, SWAGGER_ENABLED })).toBe(expected);
    },
  );
});

describe('serializeOpenApiDocument', () => {
  it('sorts object keys at every level, keeps array order, 2 spaces and a trailing newline', () => {
    const json = serializeOpenApiDocument({
      paths: { '/b': { post: {} }, '/a': { get: {} } },
      openapi: '3.0.0',
      tags: [{ name: 'z' }, { name: 'a', description: 'x' }],
    } as never);

    expect(json).toBe(
      [
        '{',
        '  "openapi": "3.0.0",',
        '  "paths": {',
        '    "/a": {',
        '      "get": {}',
        '    },',
        '    "/b": {',
        '      "post": {}',
        '    }',
        '  },',
        '  "tags": [',
        '    {',
        '      "name": "z"',
        '    },',
        '    {',
        '      "description": "x",',
        '      "name": "a"',
        '    }',
        '  ]',
        '}',
        '',
      ].join('\n'),
    );
  });

  it('gives the same text whatever the key order', () => {
    expect(serializeOpenApiDocument({ b: 1, a: { d: 2, c: 3 } } as never)).toBe(
      serializeOpenApiDocument({ a: { c: 3, d: 2 }, b: 1 } as never),
    );
  });
});
