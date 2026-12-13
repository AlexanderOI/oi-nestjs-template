import { ApiProperty } from '@nestjs/swagger';
import {
  ALL_COMPANY_PERMISSIONS,
  COMPANY_PERMISSIONS,
  type CompanyModule,
  type CompanyPermission,
} from '#/modules/authorization/permissions';

export class PermissionResponseDto {
  @ApiProperty({ enum: ALL_COMPANY_PERMISSIONS, example: 'users.view' })
  key: CompanyPermission;

  @ApiProperty({ example: 'View users' })
  label: string;
}

export class PermissionGroupResponseDto {
  @ApiProperty({ enum: Object.keys(COMPANY_PERMISSIONS), example: 'users' })
  module: CompanyModule;

  @ApiProperty({ example: 'Users' })
  label: string;

  permissions: PermissionResponseDto[];
}
