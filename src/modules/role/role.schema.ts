import {
  boolean,
  foreignKey,
  index,
  pgTable,
  primaryKey,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { companies, memberships } from '../company/company.schema.js';
import { timestamptz } from '../../platform/database/utils/columns.js';

export const roles = pgTable(
  'roles',
  {
    id: uuid().primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    description: text().notNull().default(''),
    // System roles (a company's Admin) hold every company permission and
    // can't be edited or deleted.
    isSystem: boolean('is_system').notNull().default(false),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('roles_company_id_name_key').on(t.companyId, t.name),
    // Target of membership_roles' composite key.
    unique('roles_id_company_id_key').on(t.id, t.companyId),
  ],
);

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permission: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permission] })],
);

// Both keys carry company_id, so a member only ever holds roles of the
// company they belong to.
export const membershipRoles = pgTable(
  'membership_roles',
  {
    companyId: uuid('company_id').notNull(),
    userId: uuid('user_id').notNull(),
    roleId: uuid('role_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.userId, t.roleId] }),
    foreignKey({
      name: 'membership_roles_membership_fkey',
      columns: [t.companyId, t.userId],
      foreignColumns: [memberships.companyId, memberships.userId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'membership_roles_role_fkey',
      columns: [t.roleId, t.companyId],
      foreignColumns: [roles.id, roles.companyId],
    }).onDelete('cascade'),
    index('membership_roles_role_id_idx').on(t.roleId),
  ],
);
