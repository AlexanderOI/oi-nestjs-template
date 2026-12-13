import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { SLUG_MESSAGE } from '#/modules/company/dto/create-company.dto';
import { SLUG_PATTERN } from '#/modules/company/utils/slug';

export class UpdateCompanyDto {
  @ApiProperty({ required: false })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiProperty({
    required: false,
    pattern: SLUG_PATTERN.source,
    description:
      'Unique. 3-50 characters: lowercase letters, numbers and inner hyphens.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @Matches(SLUG_PATTERN, { message: SLUG_MESSAGE })
  slug?: string;
}
