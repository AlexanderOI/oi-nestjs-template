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
import { Authenticate, CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '#/modules/authorization/auth-user';
import { RequirePermission } from '#/modules/authorization/require-permission.decorator';
import { CompanyService } from '#/modules/company/company.service';
import {
  CompanyPageResponseDto,
  CompanyResponseDto,
} from '#/modules/company/dto/company-response.dto';
import { AcceptInvitationDto } from '#/modules/invitation/dto/accept-invitation.dto';
import { AcceptInvitationResponseDto } from '#/modules/invitation/dto/accept-invitation-response.dto';
import { CreateCompanyDto } from '#/modules/company/dto/create-company.dto';
import { ListCompaniesQueryDto } from '#/modules/company/dto/list-companies-query.dto';
import { MyCompanyResponseDto } from '#/modules/company/dto/my-company-response.dto';
import { UpdateCompanyDto } from '#/modules/company/dto/update-company.dto';
import { InvitationService } from '#/modules/invitation/invitation.service';
import { ApiErrorResponse } from '#/platform/openapi/api-error-response';

const NO_TOKEN =
  'Missing, invalid or expired access token (`code: missing_credentials` when there is none)';
const GLOBAL_LIMIT =
  'Too many requests: THROTTLE_LIMIT per minute (default 100)';
const PLATFORM_ONLY = 'Not the platform admin';
const BAD_ID = 'The id is not a UUID';

@ApiTags('companies')
@ApiBearerAuth()
@ApiErrorResponse(401, NO_TOKEN)
@ApiErrorResponse(429, GLOBAL_LIMIT)
@Controller()
export class CompanyController {
  constructor(
    private readonly companies: CompanyService,
    private readonly invitations: InvitationService,
  ) {}

  @ApiOperation({
    summary: 'Create a company',
    description:
      'Creates the company and its system Admin role, and makes the caller its Admin; no X-Company-Id needed. A user may create up to MAX_COMPANIES_PER_USER companies (default 10, the personal one from sign-up included); the platform admin has no limit. The platform admin may send `adminEmail`: that email is then invited as the Admin (72 h link by email) and the platform admin does not become a member.',
  })
  @ApiCreatedResponse({ description: 'The new company', type: CompanyResponseDto })
  @ApiErrorResponse(400, 'Invalid body: `message` lists the problems')
  @ApiErrorResponse(
    403,
    'Over MAX_COMPANIES_PER_USER (`code: company_limit_reached`), or `adminEmail` from someone who is not the platform admin (`code: platform_admin_required`)',
  )
  @ApiErrorResponse(409, 'The slug is taken (`code: slug_taken`)')
  @Can.Anyone()
  @Post('companies')
  create(
    @CurrentUser() user: AuthUser,
    @Body() body: CreateCompanyDto,
  ): Promise<CompanyResponseDto> {
    return this.companies.create(user, body);
  }

  @ApiOperation({
    summary: 'List every company (platform admin)',
    description: 'Ordered by id; pass `nextCursor` as `after` for the next page.',
  })
  @ApiOkResponse({ description: 'A page of companies', type: CompanyPageResponseDto })
  @ApiErrorResponse(400, 'Invalid `limit` or `after`')
  @ApiErrorResponse(403, PLATFORM_ONLY)
  @RequirePermission('companies.view')
  @Get('companies')
  list(@Query() query: ListCompaniesQueryDto): Promise<CompanyPageResponseDto> {
    return this.companies.page(query.limit, query.after);
  }

  @ApiOperation({ summary: 'A company (platform admin)' })
  @ApiOkResponse({ description: 'The company', type: CompanyResponseDto })
  @ApiErrorResponse(400, BAD_ID)
  @ApiErrorResponse(403, PLATFORM_ONLY)
  @ApiErrorResponse(404, 'No such company')
  @RequirePermission('companies.view')
  @Get('companies/:id')
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CompanyResponseDto> {
    return this.companies.findOne(id);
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
  @Patch('companies/:id')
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
    return this.companies.update(user.companyId, body);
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
  @Post('companies/:id/deactivate')
  @HttpCode(200)
  deactivate(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CompanyResponseDto> {
    return this.companies.setActive(id, false);
  }

  @ApiOperation({ summary: 'Reactivate a company (platform admin)' })
  @ApiOkResponse({ description: 'The company', type: CompanyResponseDto })
  @ApiErrorResponse(400, BAD_ID)
  @ApiErrorResponse(403, PLATFORM_ONLY)
  @ApiErrorResponse(404, 'No such company')
  @RequirePermission('companies.deactivate')
  @Post('companies/:id/reactivate')
  @HttpCode(200)
  reactivate(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CompanyResponseDto> {
    return this.companies.setActive(id, true);
  }

  @ApiOperation({
    summary: 'The companies the caller can work in',
    description:
      'Active memberships in active companies, with your role names; needs no X-Company-Id. Pick one and send its id as X-Company-Id.',
  })
  @ApiOkResponse({ type: [MyCompanyResponseDto] })
  @Can.Anyone()
  @Get('me/companies')
  mine(@CurrentUser() user: AuthUser): Promise<MyCompanyResponseDto[]> {
    return this.companies.mine(user.id);
  }

  // One route for both cases: the link does not say whether the email has an
  // account, so the client posts the token with whatever session it has.
  @ApiOperation({
    summary: 'Accept an invitation with the token from its link',
    description:
      'The bearer token is optional. When the invited email has no account, `password` is required: the account is created with the email verified, joins the company and gets a token pair (no personal company). When it has one, the caller must be signed in as that email: the membership is activated and the password is not changed. Links are single use and expire in 72 h; a newer invitation to the same email replaces the older.',
  })
  @ApiOkResponse({
    description: 'Joined the company',
    type: AcceptInvitationResponseDto,
  })
  @ApiErrorResponse(
    400,
    'Invalid body, an unknown, used, expired or replaced invitation (`code: invalid_invitation`), or no password for a new account (`code: password_required`)',
  )
  @ApiErrorResponse(
    401,
    'The email has an account: sign in as it first (`code: sign_in_required`); or an invalid bearer token',
  )
  @ApiErrorResponse(
    403,
    'Signed in as another email (`code: invitation_email_mismatch`)',
  )
  @ApiErrorResponse(409, 'The chosen username is taken (`code: username_taken`)')
  @ApiErrorResponse(429, 'Too many requests: 10 per minute')
  @Authenticate({ optional: true })
  @Can.Anyone()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('invitations/accept')
  @HttpCode(200)
  acceptInvitation(
    @CurrentUser() user: AuthUser | null,
    @Body() body: AcceptInvitationDto,
  ): Promise<AcceptInvitationResponseDto> {
    return this.invitations.accept(body, user);
  }
}
