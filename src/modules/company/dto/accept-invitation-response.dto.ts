import { ApiProperty } from '@nestjs/swagger';
import { TokensResponseDto } from '#/modules/auth/dto/tokens-response.dto';

export class AcceptInvitationResponseDto extends TokensResponseDto {
  @ApiProperty({
    format: 'uuid',
    description: 'The company joined: send it as X-Company-Id',
  })
  companyId: string;
}
