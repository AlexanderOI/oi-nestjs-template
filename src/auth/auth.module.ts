import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthController } from '#/auth/auth.controller';
import { AuthService } from '#/auth/auth.service';
import { DrizzleRefreshTokenStore } from '#/auth/drizzle-refresh-token.store';
import { JwtAuth } from '#/auth/jwt-auth.provider';
import { UserModule } from '#/user/user.module';

@Module({
  imports: [
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        accessToken: {
          key: config.getOrThrow<string>('JWT_SECRET'),
          ttl: '15m',
        },
        refreshToken: { ttl: '30d', absoluteTtl: '90d' },
      }),
    }),
    UserModule,
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtAuth, DrizzleRefreshTokenStore],
})
export class AuthModule {}
