import { ApiProperty } from '@nestjs/swagger';
import {
  ALL_COMPANY_PERMISSIONS,
  type CompanyPermission,
} from '#/modules/authorization/permissions';

export class RoleResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  name: string;

  @ApiProperty({ description: 'Empty when it has none' })
  description: string;

  @ApiProperty({
    description:
      "The company's Admin role: every company permission, read-only",
  })
  isSystem: boolean;

  @ApiProperty({
    enum: ALL_COMPANY_PERMISSIONS,
    isArray: true,
    description: 'In catalog order; the whole catalog for the Admin role',
  })
  permissions: CompanyPermission[];

  @ApiProperty({
    description: 'Members holding it, whatever their membership status',
  })
  memberCount: number;
}
