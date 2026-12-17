import { ApiProperty, OmitType } from '@nestjs/swagger';
import { TokensResponseDto } from '#/modules/auth/dto/tokens-response.dto';

export class AuthTokensResponseDto extends OmitType(TokensResponseDto, [
  'refreshToken',
] as const) {
  @ApiProperty({
    required: false,
    description:
      'Only with `X-Auth-Transport: body` (clients without cookies). Otherwise the refresh token goes in the `refresh_token` cookie. Single use: POST /auth/refresh exchanges it for a new pair',
  })
  refreshToken?: string;
}
