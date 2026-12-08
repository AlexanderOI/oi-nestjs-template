import { ApiProperty } from '@nestjs/swagger';
import { UserResponseDto } from '#/modules/auth/dto/user-response.dto';
import {
  ALL_PERMISSIONS,
  type Permission,
} from '#/modules/authorization/permissions';

export class RoleSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'admin' })
  name: string;
}

export class AuthUserResponseDto extends UserResponseDto {
  roles: RoleSummaryDto[];

  @ApiProperty({
    enum: ALL_PERMISSIONS,
    isArray: true,
    description: 'Every permission granted by the roles',
  })
  permissions: Permission[];
}
