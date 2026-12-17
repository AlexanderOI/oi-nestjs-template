import { count, eq } from 'drizzle-orm';
import request from 'supertest';
import {
  companies,
  companySlugs,
  invitations,
  membershipRoles,
  memberships,
  rolePermissions,
  roles,
  users,
} from '#/schema';
import type { createTestApp } from './test-app.js';

export type TestApp = Awaited<ReturnType<typeof createTestApp>>;

export const PASSWORD = 'secret-123';

export interface SignedUpUser {
  id: string;
  username: string;
  email: string;
  token: string;
}

/**
 * Helpers shared by the e2e specs that sign users up through HTTP. `get`
 * returns the app created in `beforeAll`, so the helpers can be built at
 * describe time.
 */
export function e2eHelpers(get: () => Pick<TestApp, 'app' | 'db'>) {
  let seq = 0;
  const http = () => request(get().app.getHttpServer());

  // Signs up (which also creates the personal company) and signs in.
  const signUp = async (
    username = `user_${++seq}`,
  ): Promise<SignedUpUser> => {
    const email = `${username}@example.com`;
    const created = await http()
      .post('/auth/sign-up')
      .send({ email, username, name: username, password: PASSWORD })
      .expect(201);
    const { body } = await http()
      .post('/auth/sign-in')
      .send({ email, password: PASSWORD })
      .expect(200);
    return {
      id: created.body.id as string,
      username,
      email,
      token: body.accessToken as string,
    };
  };

  const makePlatformAdmin = (userId: string) =>
    get()
      .db.update(users)
      .set({ isPlatformAdmin: true })
      .where(eq(users.id, userId));

  const platformAdmin = async () => {
    const admin = await signUp();
    await makePlatformAdmin(admin.id);
    return admin;
  };

  // Row counts of every table a company, invitation or role write touches: a
  // refused request must leave them unchanged.
  const rows = async () => {
    const { db } = get();
    const n = async (
      table:
        | typeof users
        | typeof companies
        | typeof companySlugs
        | typeof memberships
        | typeof roles
        | typeof rolePermissions
        | typeof membershipRoles
        | typeof invitations,
    ) => (await db.select({ n: count() }).from(table))[0].n;
    return {
      users: await n(users),
      companies: await n(companies),
      companySlugs: await n(companySlugs),
      memberships: await n(memberships),
      roles: await n(roles),
      rolePermissions: await n(rolePermissions),
      membershipRoles: await n(membershipRoles),
      invitations: await n(invitations),
    };
  };

  return { http, signUp, makePlatformAdmin, platformAdmin, rows };
}
