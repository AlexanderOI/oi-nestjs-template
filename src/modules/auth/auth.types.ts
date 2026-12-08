import type { AuthUser } from '#/modules/authorization/auth-user';
import type {} from '@nestjs/authentication';

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: AuthUser;
  }
}
