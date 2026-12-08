import { ApiProperty } from '@nestjs/swagger';

export class TokensResponseDto {
  @ApiProperty({
    description: 'JWT to send as `Authorization: Bearer <accessToken>`',
  })
  accessToken: string;

  @ApiProperty({
    description: 'Seconds until the access token expires',
    example: 900,
  })
  expiresIn: number;

  @ApiProperty({
    description: 'Single use: POST /auth/refresh exchanges it for a new pair',
  })
  refreshToken: string;
}
