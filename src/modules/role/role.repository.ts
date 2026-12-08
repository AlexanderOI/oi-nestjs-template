import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import {
  ALL_PERMISSIONS,
  type Permission,
} from '#/modules/authorization/permissions';
import type { Database } from '#/database';
import { users } from '#/modules/user/user.schema';

export interface UserAccess {
  roles: { id: string; name: string }[];
  permissions: Permission[];
}

@Injectable()
export class RoleRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  // One query: it runs on every authenticated request. Company roles are
  // loaded per active company (companies T2); until then only the platform
  // admin, who took over the old global admin role, has permissions.
  async accessOf(userId: string): Promise<UserAccess> {
    const [row] = await this.db
      .select({ isPlatformAdmin: users.isPlatformAdmin })
      .from(users)
      .where(eq(users.id, userId));

    return {
      roles: [],
      permissions: row?.isPlatformAdmin ? ALL_PERMISSIONS : [],
    };
  }
}
