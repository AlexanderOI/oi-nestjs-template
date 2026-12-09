import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import {
  ALL_COMPANY_PERMISSIONS,
  type CompanyPermission,
} from '#/modules/authorization/permissions';

export const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const PERMISSIONS_MESSAGE =
  'each value in permissions must be a company permission (see GET /permissions)';

export class CreateRoleDto {
  @ApiProperty({
    minLength: 1,
    maxLength: 50,
    description: 'Trimmed; unique in the company, ignoring case',
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  name: string;

  @ApiProperty({ required: false, maxLength: 200, default: '' })
  @Transform(trim)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(200)
  description?: string;

  @ApiProperty({
    enum: ALL_COMPANY_PERMISSIONS,
    isArray: true,
    description:
      'Company permissions, without repeats; the caller must hold every one (403 `permission_escalation`)',
  })
  @IsArray()
  @ArrayUnique()
  @IsIn(ALL_COMPANY_PERMISSIONS, { each: true, message: PERMISSIONS_MESSAGE })
  permissions: CompanyPermission[];
}
