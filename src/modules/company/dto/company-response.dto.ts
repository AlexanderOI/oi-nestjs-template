import { ApiProperty } from '@nestjs/swagger';
import { PageResponseDto } from '#/platform/pagination/page-response.dto';

export class CompanyResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  name: string;

  @ApiProperty({ example: 'acme' })
  slug: string;

  @ApiProperty({ description: 'False once the platform admin deactivates it' })
  active: boolean;

  createdAt: Date;

  @ApiProperty({
    description:
      'Public URL of the logo (`PUT /companies/{id}/logo`); empty when it has none',
  })
  logoUrl: string;
}

export class CompanyPageResponseDto extends PageResponseDto(CompanyResponseDto) {}
