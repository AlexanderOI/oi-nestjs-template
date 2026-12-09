import { Controller, Get } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthUser } from '#/modules/authorization/auth-user';
import { CompanyService } from '#/modules/company/company.service';
import { MyCompanyResponseDto } from '#/modules/company/dto/my-company-response.dto';
import { ApiErrorResponse } from '#/platform/openapi/api-error-response';

@ApiTags('companies')
@Controller('me/companies')
export class MyCompaniesController {
  constructor(private readonly companies: CompanyService) {}

  @ApiOperation({
    summary: 'The companies the caller can work in',
    description:
      'Active memberships in active companies, with your role names; needs no X-Company-Id. Pick one and send its id as X-Company-Id.',
  })
  @ApiOkResponse({ type: [MyCompanyResponseDto] })
  @ApiErrorResponse(
    401,
    'Missing, invalid or expired access token (`code: missing_credentials` when there is none)',
  )
  @ApiErrorResponse(
    429,
    'Too many requests: THROTTLE_LIMIT per minute (default 100)',
  )
  @ApiBearerAuth()
  @Can.Anyone()
  @Get()
  list(@CurrentUser() user: AuthUser): Promise<MyCompanyResponseDto[]> {
    return this.companies.mine(user.id);
  }
}
