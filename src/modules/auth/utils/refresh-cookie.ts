import type { CookieOptions, Request, Response } from 'express';
import type { EnvironmentVariables } from '#/platform/config/env.validation';

export const REFRESH_COOKIE = 'refresh_token';
export const REFRESH_COOKIE_PATH = '/auth';
export const REFRESH_TOKEN_TTL_DAYS = 30;
export const AUTH_TRANSPORT_HEADER = 'X-Auth-Transport';

const REFRESH_TOKEN_TTL_MS = REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60_000;

export type RefreshCookieSettings = Pick<
  EnvironmentVariables,
  'REFRESH_COOKIE_SAME_SITE' | 'REFRESH_COOKIE_DOMAIN' | 'REFRESH_COOKIE_SECURE'
>;

export const REFRESH_COOKIE_SET = {
  'Set-Cookie': {
    description: `\`${REFRESH_COOKIE}\`: the refresh token, HttpOnly, Path=${REFRESH_COOKIE_PATH}, ${REFRESH_TOKEN_TTL_DAYS} days. Not set with \`${AUTH_TRANSPORT_HEADER}: body\`, which returns \`refreshToken\` in the body instead`,
    schema: { type: 'string' },
  },
};

export const ORIGIN_NOT_ALLOWED_DESCRIPTION = `An \`Origin\` outside \`CORS_ORIGINS\` on a request that sends the \`${REFRESH_COOKIE}\` cookie or would get it (\`code: origin_not_allowed\`; not with \`${AUTH_TRANSPORT_HEADER}: body\` and no cookie); nothing changed`;

export const REFRESH_COOKIE_CLEARED = {
  'Set-Cookie': {
    description: `\`${REFRESH_COOKIE}\` cleared (Max-Age=0)`,
    schema: { type: 'string' },
  },
};

export function refreshCookieOptions({
  REFRESH_COOKIE_SAME_SITE,
  REFRESH_COOKIE_DOMAIN,
  REFRESH_COOKIE_SECURE,
}: RefreshCookieSettings): CookieOptions {
  return {
    httpOnly: true,
    secure: REFRESH_COOKIE_SECURE,
    sameSite: REFRESH_COOKIE_SAME_SITE,
    path: REFRESH_COOKIE_PATH,
    ...(REFRESH_COOKIE_DOMAIN && { domain: REFRESH_COOKIE_DOMAIN }),
  };
}

export function setRefreshCookie(
  response: Response,
  refreshToken: string,
  options: CookieOptions,
) {
  response.cookie(REFRESH_COOKIE, refreshToken, {
    ...options,
    maxAge: REFRESH_TOKEN_TTL_MS,
  });
}

export function clearRefreshCookie(response: Response, options: CookieOptions) {
  response.cookie(REFRESH_COOKIE, '', { ...options, maxAge: 0 });
}

export function readRefreshCookie(request: Request): string | undefined {
  const value: unknown = request.cookies?.[REFRESH_COOKIE];

  return typeof value === 'string' && value !== '' ? value : undefined;
}

export function wantsTokensInBody(request: Request) {
  return request.get(AUTH_TRANSPORT_HEADER)?.toLowerCase() === 'body';
}
