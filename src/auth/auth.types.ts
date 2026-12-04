import type { User } from '#/database/schema';
import type {} from '@nestjs/authentication';

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: User;
    refreshTokens: false;
  }
}