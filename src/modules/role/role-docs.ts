// OpenAPI error descriptions shared by the roles and permissions routes.
export const NO_TOKEN =
  'Missing, invalid or expired access token (`code: missing_credentials` when there is none)';
export const GLOBAL_LIMIT =
  'Too many requests: THROTTLE_LIMIT per minute (default 100)';
export const NO_COMPANY =
  'No X-Company-Id (`code: company_required`) or not a UUID (`code: invalid_company_id`)';
export const forbidden = (permission: string, extra = '') =>
  `No \`${permission}\` in the company, not a member (\`code: not_a_member\`) or deactivated company (\`code: company_inactive\`)${extra}`;
