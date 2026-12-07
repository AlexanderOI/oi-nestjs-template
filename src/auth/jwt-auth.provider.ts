import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtClaims,
} from '@nestjs/authentication';
import type { AuthUser } from '#/authorization/auth-user';
import { RoleRepository } from '#/role/role.repository';
import { UserRepository } from '#/user/user.repository';

@Injectable()
export class JwtAuth extends JwtBearerProvider<AuthUser> {
  constructor(
    private readonly users: UserRepository,
    private readonly roles: RoleRepository,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this);
  }

  // A token whose `ver` is behind the user's was issued before a password
  // change or a sign-out everywhere.
  async validate({ sub, ver }: JwtClaims) {
    if (!sub) return null;
    // Loaded on every request, so a role change applies at once. Both queries
    // run together: one round trip to the database instead of two.
    const [found, access] = await Promise.all([
      this.users.findTokenOwner(sub),
      this.roles.accessOf(sub),
    ]);
    if (!found || (ver ?? 0) !== found.tokenVersion) return null;
    return { ...found.user, ...access };
  }
}
