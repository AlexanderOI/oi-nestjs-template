import type { Permission } from '#/modules/authorization/permissions';
import type { User } from '#/platform/database/schema';

export type AuthUser = User & {
  roles: { id: string; name: string }[];
  permissions: Permission[];
};
