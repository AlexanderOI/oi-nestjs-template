import { ApiProperty } from '@nestjs/swagger';
import { UserResponseDto } from '#/modules/auth/dto/user-response.dto';
import {
  ALL_COMPANY_PERMISSIONS,
  ALL_PLATFORM_PERMISSIONS,
  type CompanyPermission,
  type PlatformPermission,
} from '#/modules/authorization/permissions';

export class RoleSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Admin' })
  name: string;
}

export class AuthUserResponseDto extends UserResponseDto {
  @ApiProperty({ description: 'Sees and manages every company' })
  isPlatformAdmin: boolean;

  @ApiProperty({
    enum: ALL_PLATFORM_PERMISSIONS,
    isArray: true,
    description:
      'Permissions that need no company (the platform admin has them all)',
  })
  platformPermissions: PlatformPermission[];

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'The X-Company-Id of the request; null without it',
  })
  companyId: string | null;

  @ApiProperty({
    type: [RoleSummaryDto],
    description: 'Roles in the active company; empty without one',
  })
  roles: RoleSummaryDto[];

  @ApiProperty({
    enum: ALL_COMPANY_PERMISSIONS,
    isArray: true,
    description:
      'Permissions in the active company (every one for the platform admin); empty without one',
  })
  permissions: CompanyPermission[];
}
