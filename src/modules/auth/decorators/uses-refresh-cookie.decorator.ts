import { applyDecorators, SetMetadata, UseInterceptors } from '@nestjs/common';
import { ApiCookieAuth, ApiHeader } from '@nestjs/swagger';
import {
  REFRESH_COOKIE_MODE,
  RefreshCookieInterceptor,
  type RefreshCookieMode,
} from '#/modules/auth/refresh-cookie.interceptor';
import {
  AUTH_TRANSPORT_HEADER,
  REFRESH_COOKIE,
} from '#/modules/auth/utils/refresh-cookie';

/**
 * issue: the pair's refresh token goes to the cookie. rotate: the same, the
 * request may send the cookie, and a refused one is cleared. revoke: the
 * request may send the cookie, which is cleared. clear: the cookie is cleared.
 */
export function UsesRefreshCookie(mode: RefreshCookieMode) {
  const issues = mode === 'issue' || mode === 'rotate';
  const reads = mode === 'rotate' || mode === 'revoke';

  return applyDecorators(
    SetMetadata(REFRESH_COOKIE_MODE, mode),
    UseInterceptors(RefreshCookieInterceptor),
    ...(issues
      ? [
          ApiHeader({
            name: AUTH_TRANSPORT_HEADER,
            required: false,
            enum: ['body'],
            description: `\`body\` for clients without cookies (mobile, CLI): \`refreshToken\` comes in the body and no \`${REFRESH_COOKIE}\` cookie is set`,
          }),
        ]
      : []),
    ...(reads ? [ApiCookieAuth(REFRESH_COOKIE)] : []),
  );
}
