import type {
  CompanyPermission,
  PlatformPermission,
} from '#/modules/authorization/permissions';
import type { User } from '#/modules/user/user.schema';

export type AuthUser = User & {
  isPlatformAdmin: boolean;
  platformPermissions: PlatformPermission[];
  /** The request's X-Company-Id; null without it. */
  companyId: string | null;
  /** In the active company; empty without one. */
  roles: { id: string; name: string }[];
  /** In the active company; empty without one. */
  permissions: CompanyPermission[];
};
