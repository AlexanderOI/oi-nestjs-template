import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { companyPermissionCatalog } from '#/modules/authorization/permissions';
import { RequirePermission } from '#/modules/authorization/require-permission.decorator';
import { PermissionGroupResponseDto } from '#/modules/role/dto/permission-group-response.dto';
import {
  forbidden,
  GLOBAL_LIMIT,
  NO_COMPANY,
  NO_TOKEN,
} from '#/modules/role/role-docs';
import { ApiErrorResponse } from '#/platform/openapi/api-error-response';

@ApiTags('permissions')
@ApiBearerAuth()
@Controller('permissions')
export class PermissionController {
  @ApiOperation({
    summary: 'The permissions a role can hold',
    description:
      'The company catalog, grouped by module, with a label for each permission. Read-only: permissions are defined in code.',
  })
  @ApiOkResponse({ type: [PermissionGroupResponseDto] })
  @ApiErrorResponse(400, NO_COMPANY)
  @ApiErrorResponse(401, NO_TOKEN)
  @ApiErrorResponse(403, forbidden('roles.view'))
  @ApiErrorResponse(429, GLOBAL_LIMIT)
  @RequirePermission('roles.view')
  @Get()
  list(): PermissionGroupResponseDto[] {
    return companyPermissionCatalog();
  }
}
