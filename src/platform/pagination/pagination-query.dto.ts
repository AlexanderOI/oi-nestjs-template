import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class PaginationQueryDto {
  @ApiProperty({ required: false, minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;

  @ApiProperty({
    required: false,
    format: 'uuid',
    description: 'The `nextCursor` of the previous page; not with `page`',
  })
  @IsOptional()
  @IsUUID()
  after?: string;

  @ApiProperty({
    required: false,
    minimum: 1,
    description: 'Jumps to this page (1-based); not with `after`',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;
}
