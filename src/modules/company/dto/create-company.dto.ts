import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { SLUG_PATTERN } from '#/modules/company/utils/slug';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
// null is the same as leaving the field out.
const lowerOrAbsent = ({ value }: { value: unknown }) =>
  value === null
    ? undefined
    : typeof value === 'string'
      ? value.trim().toLowerCase()
      : value;

export const SLUG_MESSAGE =
  'slug must be 3-50 characters: lowercase letters, numbers and inner hyphens';

export class CreateCompanyDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @ApiProperty({
    required: false,
    pattern: SLUG_PATTERN.source,
    description:
      'Unique. 3-50 characters: lowercase letters, numbers and inner hyphens. Derived from the name when absent (with a -2, -3… suffix when taken).',
    example: 'acme',
  })
  @IsOptional()
  @IsString()
  @Matches(SLUG_PATTERN, { message: SLUG_MESSAGE })
  slug?: string;

  @ApiProperty({
    required: false,
    format: 'email',
    description:
      'Platform admin only: invites this email as the company Admin instead of making the caller a member.',
  })
  @Transform(lowerOrAbsent)
  @IsOptional()
  @IsEmail()
  adminEmail?: string;
}
