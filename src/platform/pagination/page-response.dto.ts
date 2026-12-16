import type { Type } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';

export function PageResponseDto<T>(item: Type<T>) {
  abstract class PageResponse {
    @ApiProperty({ type: [item] })
    items: T[];

    @ApiProperty({
      type: String,
      format: 'uuid',
      nullable: true,
      description: 'Pass as `after` for the next page; null on the last one',
    })
    nextCursor: string | null;

    @ApiProperty({ description: 'How many items the list has in all' })
    total: number;
  }

  return PageResponse;
}
