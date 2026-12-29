import { roleRefs } from '#/modules/role/utils/snapshot';

export const invitationSnapshot = (
  email: string,
  roles: { id: string; name: string }[],
) => ({ email, roles: roleRefs(roles) });
