import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { readRefreshCookie } from '#/modules/auth/utils/refresh-cookie';

export const RefreshCookie = createParamDecorator(
  (_data: unknown, context: ExecutionContext) =>
    readRefreshCookie(context.switchToHttp().getRequest<Request>()),
);
