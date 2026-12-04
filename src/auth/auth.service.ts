import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import type { SignInDto } from '#/auth/dto/sign-in.dto';
import type { SignUpDto } from '#/auth/dto/sign-up.dto';
import { UserRepository } from '#/user/user.repository';

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UserRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokens: TokenService,
  ) {}

  async signUp({ email, name, password, username }: SignUpDto) {
    const passwordHash = await this.passwordHasher.hash(password);
    return this.users.create({ email, name, password: passwordHash, username });
  }

  async signIn({ email, password }: SignInDto) {
    const found = await this.users.findCredentials(email);
    const valid = await this.passwordHasher.verify(password, found?.password);
    if (!valid || !found) {
      throw new UnauthorizedException('Invalid email or password');
    }
    return this.tokens.issue(found.user.id, { method: 'password' });
  }

  refresh(refreshToken: string) {
    return this.tokens.refresh(refreshToken);
  }

  async signOut(refreshToken: string) {
    await this.tokens.revoke(refreshToken);
  }
}
