import { BadRequestException } from '@nestjs/common';
import { ApiHeader } from '@nestjs/swagger';

export const COMPANY_HEADER = 'X-Company-Id';

export function companyRequired() {
  return new BadRequestException({
    statusCode: 400,
    error: 'Bad Request',
    message: `This route needs the ${COMPANY_HEADER} header`,
    code: 'company_required',
  });
}

export function ApiCompanyHeader({ required }: { required: boolean }) {
  return ApiHeader({
    name: COMPANY_HEADER,
    required,
    schema: { type: 'string', format: 'uuid' },
    description: required
      ? 'The active company: the caller must be an active member of it, and it must be active. 400 `company_required` without it, `invalid_company_id` when it is not a UUID; 403 `not_a_member` (also for an unknown company) or `company_inactive`.'
      : 'Optional active company: with it, `roles` and `permissions` are those of that company. 400 `invalid_company_id` when it is not a UUID; 403 `not_a_member` (also for an unknown company) or `company_inactive`.',
  });
}
