import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtClaims,
} from '@nestjs/authentication';
import type { AuthUser } from '#/modules/authorization/auth-user';
import { RoleRepository } from '#/modules/role/role.repository';
import { UserRepository } from '#/modules/user/user.repository';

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
    // Loaded on every request so a role change applies at once; roles only
    // for a still-valid token (a deleted user or a stale token stops here).
    const found = await this.users.findTokenOwner(sub);
    if (!found || (ver ?? 0) !== found.tokenVersion) return null;
    const access = await this.roles.accessOf(sub);
    return { ...found.user, ...access };
  }
}
