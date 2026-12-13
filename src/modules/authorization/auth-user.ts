import type {
  CompanyPermission,
  PlatformPermission,
} from '#/modules/authorization/permissions';
import type { User } from '#/modules/user/user.schema';

export type AuthUser = User & {
  isPlatformAdmin: boolean;
  platformPermissions: PlatformPermission[];
  companyId: string | null;
  roles: { id: string; name: string }[];
  permissions: CompanyPermission[];
};
