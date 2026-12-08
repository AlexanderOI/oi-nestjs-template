import { isOpenApiEnabled } from '#/platform/openapi/openapi';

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
