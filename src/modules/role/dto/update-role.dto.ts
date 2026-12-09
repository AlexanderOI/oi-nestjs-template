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
import {
  PERMISSIONS_MESSAGE,
  trim,
} from '#/modules/role/dto/create-role.dto';

// Fields left out stay as they are; null is refused.
export class UpdateRoleDto {
  @ApiProperty({
    required: false,
    minLength: 1,
    maxLength: 50,
    description: 'Trimmed; unique in the company, ignoring case',
  })
  @Transform(trim)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  name?: string;

  @ApiProperty({ required: false, maxLength: 200 })
  @Transform(trim)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(200)
  description?: string;

  @ApiProperty({
    required: false,
    enum: ALL_COMPANY_PERMISSIONS,
    isArray: true,
    description:
      'Replaces the whole set. The caller must hold every permission the role has now and every one sent (403 `permission_escalation`)',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayUnique()
  @IsIn(ALL_COMPANY_PERMISSIONS, { each: true, message: PERMISSIONS_MESSAGE })
  permissions?: CompanyPermission[];
}
