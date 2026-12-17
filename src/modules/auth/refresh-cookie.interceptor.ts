import {
  type CallHandler,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { RefreshTokenError, type TokenPair } from '@nestjs/authentication';
import type { CookieOptions, Request, Response } from 'express';
import { catchError, map, type Observable, tap, throwError } from 'rxjs';
import {
  clearRefreshCookie,
  readRefreshCookie,
  REFRESH_COOKIE,
  refreshCookieOptions,
  setRefreshCookie,
  wantsTokensInBody,
} from '#/modules/auth/utils/refresh-cookie';
import type { EnvironmentVariables } from '#/platform/config/env.validation';

export type RefreshCookieMode = 'issue' | 'rotate' | 'revoke' | 'clear';

export const REFRESH_COOKIE_MODE = 'auth:refresh-cookie-mode';

const ORIGIN_NOT_ALLOWED = {
  statusCode: 403,
  error: 'Forbidden',
  message: `Origin not allowed to use the ${REFRESH_COOKIE} cookie`,
  code: 'origin_not_allowed',
};

/**
 * Moves the refresh token of a token pair into the refresh_token cookie
 * (unless the client sends X-Auth-Transport: body and no cookie: a token that
 * came from the httpOnly cookie never reaches the body) and clears it on sign-out
 * or a refused refresh. A browser attaches the cookie to requests from any
 * site, so refresh and sign-out accept it only without an Origin (server-side
 * calls such as Next.js SSR) or from one in CORS_ORIGINS.
 */
@Injectable()
export class RefreshCookieInterceptor implements NestInterceptor {
  private readonly cookieOptions: CookieOptions;
  private readonly allowedOrigins: string[];

  constructor(
    private readonly reflector: Reflector,
    configService: ConfigService<EnvironmentVariables, true>,
  ) {
    this.cookieOptions = refreshCookieOptions({
      REFRESH_COOKIE_SAME_SITE: configService.get('REFRESH_COOKIE_SAME_SITE', {
        infer: true,
      }),
      REFRESH_COOKIE_DOMAIN: configService.get('REFRESH_COOKIE_DOMAIN', {
        infer: true,
      }),
      REFRESH_COOKIE_SECURE: configService.get('REFRESH_COOKIE_SECURE', {
        infer: true,
      }),
    });
    this.allowedOrigins = configService.get('CORS_ORIGINS', { infer: true });
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const mode = this.reflector.get<RefreshCookieMode>(
      REFRESH_COOKIE_MODE,
      context.getHandler(),
    );
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();

    if (mode === 'rotate' || mode === 'revoke') {
      this.assertAllowedOrigin(request);
    }

    if (mode === 'revoke' || mode === 'clear') {
      return next
        .handle()
        .pipe(tap(() => clearRefreshCookie(response, this.cookieOptions)));
    }

    return next.handle().pipe(
      map((tokens: TokenPair) => this.deliver(tokens, request, response)),
      catchError((error: unknown) => {
        if (mode === 'rotate' && error instanceof RefreshTokenError) {
          clearRefreshCookie(response, this.cookieOptions);
        }
        return throwError(() => error);
      }),
    );
  }

  private assertAllowedOrigin(request: Request) {
    const origin = request.get('Origin');

    if (
      readRefreshCookie(request) &&
      origin !== undefined &&
      !this.allowedOrigins.includes(origin)
    ) {
      throw new ForbiddenException(ORIGIN_NOT_ALLOWED);
    }
  }

  private deliver<T extends TokenPair>(
    tokens: T,
    request: Request,
    response: Response,
  ) {
    if (wantsTokensInBody(request) && !readRefreshCookie(request)) {
      return tokens;
    }

    const { refreshToken, ...rest } = tokens;
    setRefreshCookie(response, refreshToken, this.cookieOptions);

    return rest;
  }
}
