import type { Permission } from '#/authorization/permissions';
import type { User } from '#/database/schema';

/** The signed-in user, with what their roles allow. */
export type AuthUser = User & {
  roles: { id: string; name: string }[];
  permissions: Permission[];
};
