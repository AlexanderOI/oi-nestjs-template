import type { AuthUser } from '#/authorization/auth-user';
import type {} from '@nestjs/authentication';

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: AuthUser;
  }
}
