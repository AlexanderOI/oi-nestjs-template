import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthUser } from '#/modules/authorization/auth-user';
import { companyRequired } from '#/modules/authorization/company-header';
import { RequirePermission } from '#/modules/authorization/require-permission.decorator';
import {
  BAD_ID,
  forbidden,
  NO_COMPANY,
} from '#/modules/authorization/utils/error-descriptions';
import { CreateRoleDto } from '#/modules/role/dto/create-role.dto';
import { RoleResponseDto } from '#/modules/role/dto/role-response.dto';
import { UpdateRoleDto } from '#/modules/role/dto/update-role.dto';
import { type RoleCaller, RoleService } from '#/modules/role/role.service';
import { ApiErrorResponse } from '#/platform/openapi/api-error-response';
import { GLOBAL_LIMIT, NO_TOKEN } from '#/platform/openapi/error-descriptions';

const NOT_FOUND = 'No such role in the company';
const ESCALATION =
  ', or it would grant, change or remove a permission the caller does not hold (`code: permission_escalation`)';
const READONLY = ', the Admin role (`code: system_role_readonly`)';
const NAME_TAKEN =
  'The company has a role with this name, ignoring case (`code: role_name_taken`)';

// RequirePermission() refuses a company permission without X-Company-Id.
function activeCompany(user: AuthUser): RoleCaller {
  if (user.companyId === null) throw companyRequired();
  return {
    id: user.id,
    companyId: user.companyId,
    permissions: user.permissions,
  };
}

@ApiTags('roles')
@ApiBearerAuth()
@ApiErrorResponse(401, NO_TOKEN)
@ApiErrorResponse(429, GLOBAL_LIMIT)
@Controller('roles')
export class RoleController {
  constructor(private readonly roleService: RoleService) {}

  @ApiOperation({
    summary: "The company's roles",
    description: 'The system Admin role first, then the rest by name.',
  })
  @ApiOkResponse({ type: [RoleResponseDto] })
  @ApiErrorResponse(400, NO_COMPANY)
  @ApiErrorResponse(403, forbidden('roles.view'))
  @RequirePermission('roles.view')
  @Get()
  list(@CurrentUser() user: AuthUser): Promise<RoleResponseDto[]> {
    return this.roleService.list(activeCompany(user).companyId);
  }

  @ApiOperation({ summary: 'A role of the company' })
  @ApiOkResponse({ type: RoleResponseDto })
  @ApiErrorResponse(400, BAD_ID)
  @ApiErrorResponse(403, forbidden('roles.view'))
  @ApiErrorResponse(404, NOT_FOUND)
  @RequirePermission('roles.view')
  @Get(':id')
  findOne(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RoleResponseDto> {
    return this.roleService.findOne(activeCompany(user).companyId, id);
  }

  @ApiOperation({
    summary: 'Create a role',
    description:
      'The caller must hold every permission it gives the role in this company.',
  })
  @ApiCreatedResponse({ type: RoleResponseDto })
  @ApiErrorResponse(
    400,
    `Invalid body: \`message\` lists the problems (a permission outside the company catalog included), or ${NO_COMPANY}`,
  )
  @ApiErrorResponse(403, forbidden('roles.create', ESCALATION))
  @ApiErrorResponse(409, NAME_TAKEN)
  @RequirePermission('roles.create')
  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @Body() body: CreateRoleDto,
  ): Promise<RoleResponseDto> {
    return this.roleService.create(activeCompany(user), body);
  }

  @ApiOperation({
    summary: 'Edit a role',
    description:
      '`permissions` replaces the whole set. The caller must hold every permission the role has and every one sent; the Admin role is read-only.',
  })
  @ApiOkResponse({ type: RoleResponseDto })
  @ApiErrorResponse(400, `Invalid body or id, or ${NO_COMPANY}`)
  @ApiErrorResponse(403, forbidden('roles.edit', `${READONLY}${ESCALATION}`))
  @ApiErrorResponse(404, NOT_FOUND)
  @ApiErrorResponse(409, NAME_TAKEN)
  @RequirePermission('roles.edit')
  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateRoleDto,
  ): Promise<RoleResponseDto> {
    return this.roleService.update(activeCompany(user), id, body);
  }

  @ApiOperation({
    summary: 'Delete a role',
    description:
      'Its members lose it at once. The caller must hold every permission it has; the Admin role cannot be deleted.',
  })
  @ApiNoContentResponse({ description: 'Deleted' })
  @ApiErrorResponse(400, BAD_ID)
  @ApiErrorResponse(403, forbidden('roles.delete', `${READONLY}${ESCALATION}`))
  @ApiErrorResponse(404, NOT_FOUND)
  @RequirePermission('roles.delete')
  @Delete(':id')
  @HttpCode(204)
  delete(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.roleService.delete(activeCompany(user), id);
  }
}
