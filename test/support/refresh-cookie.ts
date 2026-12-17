import type { Response } from 'supertest';

/**
 * The refresh_token cookie as e2e tests see it. test/support/e2e-env.ts pins
 * REFRESH_COOKIE_SECURE=true; SameSite is the default lax and there is no
 * REFRESH_COOKIE_DOMAIN.
 */
export const REFRESH_COOKIE_ATTRIBUTES = {
  'max-age': '2592000',
  path: '/auth',
  httponly: true,
  secure: true,
  samesite: 'Lax',
};

export const CLEARED_COOKIE = {
  value: '',
  attributes: { ...REFRESH_COOKIE_ATTRIBUTES, 'max-age': '0' },
};

// The refresh_token Set-Cookie of a response, without `Expires` (Express
// derives it from Max-Age), or undefined when there is none.
export function refreshCookieOf(res: Response) {
  const header = res.headers['set-cookie'] as unknown as string[] | undefined;
  const cookies = (header ?? []).filter((c) => c.startsWith('refresh_token='));
  if (cookies.length === 0) return undefined;

  expect(cookies).toHaveLength(1);
  const [pair, ...attributes] = cookies[0].split(/;\s*/);
  return {
    value: decodeURIComponent(pair.slice('refresh_token='.length)),
    attributes: Object.fromEntries(
      attributes
        .map((attribute) => attribute.split('='))
        .filter(([name]) => name.toLowerCase() !== 'expires')
        .map(([name, value]) => [name.toLowerCase(), value ?? true]),
    ),
  };
}
