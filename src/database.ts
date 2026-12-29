import { defineRelations } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '#/schema';

export const relations = defineRelations(schema, (r) => ({
  users: {
    memberships: r.many.memberships(),
  },
  companies: {
    memberships: r.many.memberships(),
    roles: r.many.roles(),
    invitations: r.many.invitations(),
    slugs: r.many.companySlugs(),
  },
  auditLogs: {
    user: r.one.users({
      from: r.auditLogs.userId,
      to: r.users.id,
    }),
  },
  companySlugs: {
    company: r.one.companies({
      from: r.companySlugs.companyId,
      to: r.companies.id,
      optional: false,
    }),
  },
  memberships: {
    company: r.one.companies({
      from: r.memberships.companyId,
      to: r.companies.id,
      optional: false,
    }),
    user: r.one.users({
      from: r.memberships.userId,
      to: r.users.id,
      optional: false,
    }),
    roles: r.many.roles({
      from: [
        r.memberships.companyId.through(r.membershipRoles.companyId),
        r.memberships.userId.through(r.membershipRoles.userId),
      ],
      to: [
        r.roles.companyId.through(r.membershipRoles.companyId),
        r.roles.id.through(r.membershipRoles.roleId),
      ],
    }),
  },
  roles: {
    company: r.one.companies({
      from: r.roles.companyId,
      to: r.companies.id,
      optional: false,
    }),
    permissions: r.many.rolePermissions(),
  },
  rolePermissions: {
    role: r.one.roles({
      from: r.rolePermissions.roleId,
      to: r.roles.id,
      optional: false,
    }),
  },
  invitations: {
    company: r.one.companies({
      from: r.invitations.companyId,
      to: r.companies.id,
      optional: false,
    }),
  },
}));

export type Database = NodePgDatabase<typeof relations>;

export type Transaction = Parameters<
  Parameters<Database['transaction']>[0]
>[0];

export type Executor = Database | Transaction;
