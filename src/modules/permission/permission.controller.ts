import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { companyPermissionCatalog } from '#/modules/authorization/permissions';
import { RequirePermission } from '#/modules/authorization/require-permission.decorator';
import { PermissionGroupResponseDto } from '#/modules/permission/dto/permission-group-response.dto';
import { ApiErrorResponse } from '#/platform/openapi/api-error-response';

const NO_TOKEN =
  'Missing, invalid or expired access token (`code: missing_credentials` when there is none)';
const GLOBAL_LIMIT =
  'Too many requests: THROTTLE_LIMIT per minute (default 100)';
const NO_COMPANY =
  'No X-Company-Id (`code: company_required`) or not a UUID (`code: invalid_company_id`)';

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
  @ApiErrorResponse(
    403,
    'No `roles.view` in the company, not a member (`code: not_a_member`) or deactivated company (`code: company_inactive`)',
  )
  @ApiErrorResponse(429, GLOBAL_LIMIT)
  @RequirePermission('roles.view')
  @Get()
  list(): PermissionGroupResponseDto[] {
    return companyPermissionCatalog();
  }
}
