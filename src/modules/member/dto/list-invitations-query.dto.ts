import { INVITATION_SORTS } from '#/modules/invitation/invitation.repository';
import { PaginationQuery } from '#/platform/pagination/pagination-query.dto';

export class ListInvitationsQueryDto extends PaginationQuery(INVITATION_SORTS, {
  q: 'Part of the email, ignoring case',
}) {}
