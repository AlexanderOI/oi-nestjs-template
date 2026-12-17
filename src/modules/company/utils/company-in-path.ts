import { ForbiddenException, ParseUUIDPipe } from '@nestjs/common';
import type { AuthUser } from '#/modules/authorization/auth-user';

const parseId = new ParseUUIDPipe();

/**
 * A route on `/companies/:id` that works in the request's company: `:id` must
 * be a UUID (400, as ParseUUIDPipe answers) and the company in X-Company-Id
 * (403 `company_mismatch`). Returns that company's id. Upload routes call it
 * inside discardOnError(), since their pipes run after the file is stored.
 */
export async function companyInPath(
  authUser: AuthUser,
  id: string,
): Promise<string> {
  await parseId.transform(id, { type: 'param', data: 'id' });

  if (!authUser.companyId || authUser.companyId !== id.toLowerCase()) {
    throw new ForbiddenException({
      statusCode: 403,
      error: 'Forbidden',
      message: 'X-Company-Id must be the company in the path',
      code: 'company_mismatch',
    });
  }

  return authUser.companyId;
}
