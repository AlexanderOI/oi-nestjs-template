import { COMPANY_HEADER } from '#/modules/authorization/company-header';

export const NO_COMPANY = `No ${COMPANY_HEADER} (\`code: company_required\`) or not a UUID (\`code: invalid_company_id\`)`;

export const BAD_ID = `The id is not a UUID, or ${NO_COMPANY}`;

export const forbidden = (permission: string, extra = '') =>
  `No \`${permission}\` in the company, not a member (\`code: not_a_member\`) or deactivated company (\`code: company_inactive\`)${extra}`;
