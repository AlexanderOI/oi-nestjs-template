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
}

export class CompanyPageResponseDto extends PageResponseDto(CompanyResponseDto) {}
