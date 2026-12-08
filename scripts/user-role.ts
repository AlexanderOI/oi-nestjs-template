// Gives a user a role, e.g. the first admin: bun run user:role ana@example.com admin
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { roles, userRoles, users } from '../src/platform/database/schema.js';

const [email, roleName] = process.argv.slice(2);
if (!email || !roleName) {
  console.error('Usage: bun run user:role <email> <role>');
  process.exit(1);
}

const db = drizzle(process.env.DATABASE_URL!);
try {
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email.trim().toLowerCase()));
  const [role] = await db
    .select({ id: roles.id })
    .from(roles)
    .where(eq(roles.name, roleName));
  if (!user) throw new Error(`No user with the email ${email}`);
  if (!role) throw new Error(`No role named ${roleName}`);

  const added = await db
    .insert(userRoles)
    .values({ userId: user.id, roleId: role.id })
    .onConflictDoNothing()
    .returning();
  console.log(
    added.length > 0
      ? `${email} now has the role ${roleName}`
      : `${email} already had the role ${roleName}`,
  );
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
