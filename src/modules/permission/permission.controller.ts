import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { companyPermissionCatalog } from '#/modules/authorization/permissions';
import { RequirePermission } from '#/modules/authorization/require-permission.decorator';
import {
  forbidden,
  NO_COMPANY,
} from '#/modules/authorization/utils/error-descriptions';
import { PermissionGroupResponseDto } from '#/modules/permission/dto/permission-group-response.dto';
import { ApiErrorResponse } from '#/platform/openapi/api-error-response';
import { GLOBAL_LIMIT, NO_TOKEN } from '#/platform/openapi/error-descriptions';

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
