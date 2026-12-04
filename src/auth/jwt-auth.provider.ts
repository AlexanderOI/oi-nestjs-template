import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtClaims,
} from '@nestjs/authentication';
import type { User } from '#/database/schema';
import { UserRepository } from '#/user/user.repository';

@Injectable()
export class JwtAuth extends JwtBearerProvider<User> {
  constructor(
    private readonly users: UserRepository,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this);
  }

  // A token whose `ver` is behind the user's was issued before a password
  // change or a sign-out everywhere.
  async validate({ sub, ver }: JwtClaims) {
    if (!sub) return null;
    const found = await this.users.findWithTokenVersion(sub);
    if (!found || (ver ?? 0) !== found.tokenVersion) return null;
    return found.user;
  }
}
