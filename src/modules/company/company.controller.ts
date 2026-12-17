import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthUser } from '#/modules/authorization/auth-user';
import { RequirePermission } from '#/modules/authorization/require-permission.decorator';
import { CompanyService } from '#/modules/company/company.service';
import {
  CompanyPageResponseDto,
  CompanyResponseDto,
} from '#/modules/company/dto/company-response.dto';
import { CreateCompanyDto } from '#/modules/company/dto/create-company.dto';
import { ListCompaniesQueryDto } from '#/modules/company/dto/list-companies-query.dto';
import { MyCompanyResponseDto } from '#/modules/company/dto/my-company-response.dto';
import { UpdateCompanyDto } from '#/modules/company/dto/update-company.dto';
import { ApiErrorResponse } from '#/platform/openapi/api-error-response';
import {
  GLOBAL_LIMIT,
  INVALID_PAGINATION,
  NO_TOKEN,
  VALIDATION_FAILED,
} from '#/platform/openapi/error-descriptions';

const PLATFORM_ONLY = 'Not the platform admin';
const BAD_ID = 'The id is not a UUID';

@ApiTags('companies')
@ApiBearerAuth()
@ApiErrorResponse(401, NO_TOKEN)
@ApiErrorResponse(429, GLOBAL_LIMIT)
@Controller('companies')
export class CompanyController {
  constructor(private readonly companyService: CompanyService) {}

  @ApiOperation({
    summary: 'Create a company',
    description:
      'Creates the company and its system Admin role, and makes the caller its Admin; no X-Company-Id needed. A user may create up to MAX_COMPANIES_PER_USER companies (default 10, the personal one from sign-up included); the platform admin has no limit. The platform admin may send `adminEmail`: that email is then invited as the Admin (72 h link by email) and the platform admin does not become a member.',
  })
  @ApiCreatedResponse({ description: 'The new company', type: CompanyResponseDto })
  @ApiErrorResponse(400, VALIDATION_FAILED)
  @ApiErrorResponse(
    403,
    'Over MAX_COMPANIES_PER_USER (`code: company_limit_reached`), or `adminEmail` from someone who is not the platform admin (`code: platform_admin_required`)',
  )
  @ApiErrorResponse(409, 'The slug is taken (`code: slug_taken`)')
  @Can.Anyone()
  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @Body() body: CreateCompanyDto,
  ): Promise<CompanyResponseDto> {
    return this.companyService.create(user, body);
  }

  @ApiOperation({
    summary: 'List every company (platform admin)',
    description:
      'Newest first unless `sort` says otherwise (`createdAt` or `name`, ignoring case; `-` for descending); `q` keeps the companies whose name contains it, ignoring case. Pass `nextCursor` as `after`, with the same `sort` and `q`, for the next page, or `page` to jump to a page; `total` counts the companies matching `q`. Pages by `page` may repeat or skip companies created or removed meanwhile; `after` does not.',
  })
  @ApiOkResponse({ description: 'A page of companies', type: CompanyPageResponseDto })
  @ApiErrorResponse(400, INVALID_PAGINATION)
  @ApiErrorResponse(403, PLATFORM_ONLY)
  @RequirePermission('companies.view')
  @Get()
  list(@Query() query: ListCompaniesQueryDto): Promise<CompanyPageResponseDto> {
    return this.companyService.page(query);
  }

  // Before ':id', which would otherwise take 'mine' as an id.
  @ApiOperation({
    summary: 'The companies the caller can work in',
    description:
      'Active memberships in active companies, with your role names; needs no X-Company-Id. Pick one and send its id as X-Company-Id.',
  })
  @ApiOkResponse({ type: [MyCompanyResponseDto] })
  @Can.Anyone()
  @Get('mine')
  mine(@CurrentUser() user: AuthUser): Promise<MyCompanyResponseDto[]> {
    return this.companyService.mine(user.id);
  }

  @ApiOperation({ summary: 'A company (platform admin)' })
  @ApiOkResponse({ description: 'The company', type: CompanyResponseDto })
  @ApiErrorResponse(400, BAD_ID)
  @ApiErrorResponse(403, PLATFORM_ONLY)
  @ApiErrorResponse(404, 'No such company')
  @RequirePermission('companies.view')
  @Get(':id')
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CompanyResponseDto> {
    return this.companyService.findOne(id);
  }

  @ApiOperation({
    summary: 'Rename the company',
    description:
      'Needs `company.edit` in the company, which must be the one in X-Company-Id (the platform admin may edit any active company that way). Changing the username of its creator never renames it.',
  })
  @ApiOkResponse({ description: 'The company', type: CompanyResponseDto })
  @ApiErrorResponse(
    400,
    'Invalid body or id, or no X-Company-Id (`code: company_required`)',
  )
  @ApiErrorResponse(
    403,
    'No `company.edit`, not a member (`code: not_a_member`), deactivated company (`code: company_inactive`), or X-Company-Id is another company (`code: company_mismatch`)',
  )
  @ApiErrorResponse(404, 'No such company')
  @ApiErrorResponse(409, 'The slug is taken (`code: slug_taken`)')
  @RequirePermission('company.edit')
  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateCompanyDto,
  ): Promise<CompanyResponseDto> {
    if (user.companyId !== id.toLowerCase()) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        message: 'X-Company-Id must be the company in the path',
        code: 'company_mismatch',
      });
    }

    return this.companyService.update(user.companyId, body);
  }

  @ApiOperation({
    summary: 'Deactivate a company (platform admin)',
    description:
      'Its members lose access at once: requests with its X-Company-Id answer 403 `company_inactive`.',
  })
  @ApiOkResponse({ description: 'The company', type: CompanyResponseDto })
  @ApiErrorResponse(400, BAD_ID)
  @ApiErrorResponse(403, PLATFORM_ONLY)
  @ApiErrorResponse(404, 'No such company')
  @RequirePermission('companies.deactivate')
  @Post(':id/deactivate')
  @HttpCode(200)
  deactivate(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CompanyResponseDto> {
    return this.companyService.setActive(id, false);
  }

  @ApiOperation({ summary: 'Reactivate a company (platform admin)' })
  @ApiOkResponse({ description: 'The company', type: CompanyResponseDto })
  @ApiErrorResponse(400, BAD_ID)
  @ApiErrorResponse(403, PLATFORM_ONLY)
  @ApiErrorResponse(404, 'No such company')
  @RequirePermission('companies.deactivate')
  @Post(':id/reactivate')
  @HttpCode(200)
  reactivate(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CompanyResponseDto> {
    return this.companyService.setActive(id, true);
  }
}
