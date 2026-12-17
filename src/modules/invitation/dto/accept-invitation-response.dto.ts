import { ApiProperty } from '@nestjs/swagger';
import { AuthTokensResponseDto } from '#/modules/auth/dto/auth-tokens-response.dto';

export class AcceptInvitationResponseDto extends AuthTokensResponseDto {
  @ApiProperty({
    format: 'uuid',
    description: 'The company joined: send it as X-Company-Id',
  })
  companyId: string;
}
