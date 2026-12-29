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
  Put,
  Query,
  UploadedFile,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { StoredUpload } from '@nestjs/storage';
import type { AuthUser } from '#/modules/authorization/auth-user';
import { ApiCompanyHeader } from '#/modules/authorization/company-header';
import { RequirePermission } from '#/modules/authorization/require-permission.decorator';
import { CompanyService } from '#/modules/company/company.service';
import { CompanyBySlugResponseDto } from '#/modules/company/dto/company-by-slug-response.dto';
import {
  CompanyPageResponseDto,
  CompanyResponseDto,
} from '#/modules/company/dto/company-response.dto';
import { CreateCompanyDto } from '#/modules/company/dto/create-company.dto';
import { ListCompaniesQueryDto } from '#/modules/company/dto/list-companies-query.dto';
import { MyCompanyResponseDto } from '#/modules/company/dto/my-company-response.dto';
import { UpdateCompanyDto } from '#/modules/company/dto/update-company.dto';
import {
  LOGO_FIELD,
  LOGO_FOLDER,
  LOGO_TYPES,
  MAX_LOGO_SIZE,
} from '#/modules/company/utils/logo';
import { ApiErrorResponse } from '#/platform/openapi/api-error-response';
import {
  GLOBAL_LIMIT,
  INVALID_PAGINATION,
  NO_TOKEN,
  VALIDATION_FAILED,
} from '#/platform/openapi/error-descriptions';
import { formatSize } from '#/platform/storage/file-types';
import { PUBLIC_DISK } from '#/platform/storage/storage.config';
import { UploadFile } from '#/platform/storage/upload-file.decorator';

const PLATFORM_ONLY = 'Not the platform admin';
const BAD_ID = 'The id is not a UUID';
const NOT_FOUND = 'No such company';
const EDIT_IN_COMPANY =
  'Needs `company.edit` in the company, which must be the one in X-Company-Id (the platform admin may edit any active company that way).';
const BAD_ID_OR_HEADER = 'The id is not a UUID, or no X-Company-Id (`code: company_required`)';
const NO_EDIT =
  'No `company.edit`, not a member (`code: not_a_member`), deactivated company (`code: company_inactive`), or X-Company-Id is another company (`code: company_mismatch`)';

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
    @CurrentUser() authUser: AuthUser,
    @Body() body: CreateCompanyDto,
  ): Promise<CompanyResponseDto> {
    return this.companyService.create(authUser, body);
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
  mine(@CurrentUser() authUser: AuthUser): Promise<MyCompanyResponseDto[]> {
    return this.companyService.mine(authUser.id);
  }

  @ApiOperation({
    summary: 'Find one of your companies by its slug',
    description:
      'Resolves a current or earlier slug (slugs a company had stay reserved for it; case and surrounding spaces are ignored) for an active member of the active company, or for the platform admin; needs no X-Company-Id. `redirected` is true for an earlier slug: redirect to `slug`. Any other company answers 404 exactly like a missing slug.',
  })
  @ApiOkResponse({ type: CompanyBySlugResponseDto })
  @ApiErrorResponse(404, 'No such company, or not one of yours')
  @Can.Anyone()
  @Get('by-slug/:slug')
  findBySlug(
    @CurrentUser() authUser: AuthUser,
    @Param('slug') slug: string,
  ): Promise<CompanyBySlugResponseDto> {
    return this.companyService.findBySlug(authUser, slug);
  }

  @ApiOperation({ summary: 'A company (platform admin)' })
  @ApiOkResponse({ description: 'The company', type: CompanyResponseDto })
  @ApiErrorResponse(400, BAD_ID)
  @ApiErrorResponse(403, PLATFORM_ONLY)
  @ApiErrorResponse(404, NOT_FOUND)
  @RequirePermission('companies.view')
  @Get(':id')
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CompanyResponseDto> {
    return this.companyService.findOne(id);
  }

  @ApiOperation({
    summary: 'Rename the company',
    description: `${EDIT_IN_COMPANY} A new slug keeps the previous one reserved for this company: no other company can take it, \`GET /companies/by-slug/:slug\` still finds it, and the company may go back to it. Changing the username of its creator never renames it.`,
  })
  @ApiOkResponse({ description: 'The company', type: CompanyResponseDto })
  @ApiErrorResponse(
    400,
    'Invalid body or id, or no X-Company-Id (`code: company_required`)',
  )
  @ApiErrorResponse(403, NO_EDIT)
  @ApiErrorResponse(404, NOT_FOUND)
  @ApiErrorResponse(
    409,
    'The slug is taken, now or before, by another company (`code: slug_taken`)',
  )
  @RequirePermission('company.edit')
  @Patch(':id')
  update(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateCompanyDto,
  ): Promise<CompanyResponseDto> {
    return this.companyService.update(authUser, id, body);
  }

  @ApiOperation({
    summary: 'Upload or replace the company logo',
    description: `${EDIT_IN_COMPANY} A \`multipart/form-data\` body with the image as the \`logo\` field: JPEG, PNG or WebP (the type is detected from the bytes, not the name), up to ${formatSize(MAX_LOGO_SIZE)}. Answers the company with \`logoUrl\` set to the image public URL; the previous image is deleted. Each upload gets a new URL, cached for good. A refused request stores nothing.`,
  })
  @ApiOkResponse({ description: 'The company, with the new logo URL', type: CompanyResponseDto })
  @ApiErrorResponse(400, BAD_ID_OR_HEADER)
  @ApiErrorResponse(403, NO_EDIT)
  @ApiErrorResponse(404, NOT_FOUND)
  @RequirePermission('company.edit')
  @UploadFile({
    field: LOGO_FIELD,
    disk: PUBLIC_DISK,
    folder: LOGO_FOLDER,
    contentTypes: LOGO_TYPES,
    maxSize: MAX_LOGO_SIZE,
  })
  @Put(':id/logo')
  replaceLogo(
    @CurrentUser() authUser: AuthUser,
    @Param('id') id: string,
    @UploadedFile() file: StoredUpload,
  ): Promise<CompanyResponseDto> {
    return this.companyService.replaceLogo(authUser, id, file.key);
  }

  @ApiOperation({
    summary: 'Remove the company logo',
    description: `${EDIT_IN_COMPANY} Deletes the image and answers the company with \`logoUrl\` empty. Without a logo it changes nothing.`,
  })
  @ApiOkResponse({ description: 'The company, without logo', type: CompanyResponseDto })
  @ApiErrorResponse(400, BAD_ID_OR_HEADER)
  @ApiErrorResponse(403, NO_EDIT)
  @ApiErrorResponse(404, NOT_FOUND)
  @RequirePermission('company.edit')
  @Delete(':id/logo')
  removeLogo(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CompanyResponseDto> {
    return this.companyService.removeLogo(authUser, id);
  }

  @ApiOperation({
    summary: 'Leave the company',
    description:
      'The caller stops being a member of the company in the path, which must be the one in X-Company-Id: the membership and its roles are deleted, and coming back needs a new invitation. The account, its sessions and its other companies keep working; requests with this X-Company-Id answer 403 `not_a_member` at once. The last company may be left too: GET /companies/mine then answers an empty list. An account created by accepting this company\'s invitation (`bound` in GET /users) cannot leave it.',
  })
  @ApiNoContentResponse({ description: 'Left' })
  @ApiErrorResponse(400, BAD_ID_OR_HEADER)
  @ApiErrorResponse(
    403,
    'Not an active member (`code: not_a_member`, also the platform admin who is not one), deactivated company (`code: company_inactive`), X-Company-Id is another company (`code: company_mismatch`), or the account was created by this company\'s invitation (`code: company_bound`)',
  )
  @ApiErrorResponse(
    409,
    'The caller is the last active Admin of the company (`code: last_admin`)',
  )
  @ApiCompanyHeader({ required: true })
  @Can.Anyone()
  @Post(':id/leave')
  @HttpCode(204)
  leave(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.companyService.leave(authUser, id);
  }

  @ApiOperation({
    summary: 'Deactivate a company (platform admin)',
    description:
      'Its members lose access at once: requests with its X-Company-Id answer 403 `company_inactive`.',
  })
  @ApiOkResponse({ description: 'The company', type: CompanyResponseDto })
  @ApiErrorResponse(400, BAD_ID)
  @ApiErrorResponse(403, PLATFORM_ONLY)
  @ApiErrorResponse(404, NOT_FOUND)
  @RequirePermission('companies.deactivate')
  @Post(':id/deactivate')
  @HttpCode(200)
  deactivate(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CompanyResponseDto> {
    return this.companyService.setActive(authUser.id, id, false);
  }

  @ApiOperation({ summary: 'Reactivate a company (platform admin)' })
  @ApiOkResponse({ description: 'The company', type: CompanyResponseDto })
  @ApiErrorResponse(400, BAD_ID)
  @ApiErrorResponse(403, PLATFORM_ONLY)
  @ApiErrorResponse(404, NOT_FOUND)
  @RequirePermission('companies.deactivate')
  @Post(':id/reactivate')
  @HttpCode(200)
  reactivate(
    @CurrentUser() authUser: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CompanyResponseDto> {
    return this.companyService.setActive(authUser.id, id, true);
  }
}
