import type { Permission } from '#/authorization/permissions';
import type { User } from '#/database/schema';

export type AuthUser = User & {
  roles: { id: string; name: string }[];
  permissions: Permission[];
};
