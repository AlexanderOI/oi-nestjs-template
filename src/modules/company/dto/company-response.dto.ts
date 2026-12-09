import { ApiProperty } from '@nestjs/swagger';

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

export class CompanyPageResponseDto {
  items: CompanyResponseDto[];

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Pass as `after` for the next page; null on the last one',
  })
  nextCursor: string | null;
}
