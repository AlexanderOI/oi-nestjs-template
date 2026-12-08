// Creates the platform admin, or makes an existing user one:
// ADMIN_EMAIL=ana@example.com bun run admin:create
import { randomBytes } from 'node:crypto';
import { PasswordHasher } from '@nestjs/authentication';
import { isEmail } from 'class-validator';
import { DrizzleQueryError, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { PgAsyncDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { users } from '../src/schema.js';

const USAGE =
  'Usage: ADMIN_EMAIL=<email> [ADMIN_NAME=<name>] [ADMIN_USERNAME=<username>] bun run admin:create';
// The same rules sign-up applies (src/modules/auth/dto/sign-up.dto.ts).
const USERNAME = /^[a-z0-9_]{3,30}$/;
const NAME_MAX_LENGTH = 100;

type Db = PgAsyncDatabase<PgQueryResultHKT, any>;
type Env = Record<string, string | undefined>;

export interface AdminCreateIo {
  log(message: string): void;
  error(message: string): void;
}

class AdminCreateError extends Error {}

function readInput(env: Env) {
  const rawEmail = env.ADMIN_EMAIL?.trim();
  if (!rawEmail) throw new AdminCreateError(USAGE);
  const email = rawEmail.toLowerCase();
  if (!isEmail(email)) {
    throw new AdminCreateError(`Invalid ADMIN_EMAIL: ${rawEmail}`);
  }
  return {
    email,
    name: env.ADMIN_NAME?.trim() || 'Admin',
    username:
      env.ADMIN_USERNAME?.trim().toLowerCase() ||
      email.slice(0, email.indexOf('@')),
  };
}

async function createAdmin(
  db: Db,
  hasher: PasswordHasher,
  input: ReturnType<typeof readInput>,
): Promise<string> {
  return db.transaction(async (tx) => {
    // An existing account keeps its password and data; it only gets the flag,
    // and only once it has proved it owns the inbox: anyone may sign up with
    // the admin's email before this runs.
    const [existing] = await tx
      .select({
        id: users.id,
        verified: users.verified,
        isPlatformAdmin: users.isPlatformAdmin,
      })
      .from(users)
      .where(eq(users.email, input.email));
    if (existing && !existing.verified) {
      throw new AdminCreateError(
        `${input.email} exists but its email is not verified: verify it (or delete the account) before making it a platform admin`,
      );
    }
    if (existing) {
      if (!existing.isPlatformAdmin) {
        await tx
          .update(users)
          .set({ isPlatformAdmin: true })
          .where(eq(users.id, existing.id));
      }
      return `${input.email} already exists and ${existing.isPlatformAdmin ? 'already was' : 'is now'} a platform admin; nothing else was changed.`;
    }

    if (!USERNAME.test(input.username)) {
      throw new AdminCreateError(
        `The username ${input.username} is invalid: 3-30 characters, letters, numbers or _; set ADMIN_USERNAME`,
      );
    }
    if (input.name.length > NAME_MAX_LENGTH) {
      throw new AdminCreateError(
        `ADMIN_NAME is longer than ${NAME_MAX_LENGTH} characters`,
      );
    }

    const [taken] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, input.username));
    if (taken) {
      throw new AdminCreateError(
        `The username ${input.username} is already taken by another user: choose another with ADMIN_USERNAME`,
      );
    }

    const password = randomBytes(24).toString('base64url');
    await tx
      .insert(users)
      .values({
        ...input,
        verified: true,
        isPlatformAdmin: true,
        password: await hasher.hash(password),
      });
    return [
      `Created the platform admin ${input.email} (username ${input.username}).`,
      `Password (shown only once): ${password}`,
      'Sign in and change it now with POST /auth/change-password.',
    ].join('\n');
  });
}

// 42703 = undefined_column, on a cause of Drizzle's error.
function isUndefinedColumn(error: unknown): boolean {
  for (
    let e = error as { code?: string; cause?: unknown } | undefined;
    e;
    e = e.cause as typeof e
  ) {
    if (e.code === '42703') return true;
  }
  return false;
}

// Drizzle's message holds the SQL, and its params (the password hash) when
// paramsInErrors is on: print the driver's cause instead.
export function errorMessage(error: unknown): string {
  if (error instanceof AdminCreateError) return error.message;
  if (isUndefinedColumn(error)) {
    return 'The database is not migrated (users has no is_platform_admin): run bun run db:migrate first';
  }
  if (error instanceof DrizzleQueryError) {
    return `Could not create the platform admin: ${error.cause?.message ?? 'the database query failed'}`;
  }
  return `Could not create the platform admin: ${error instanceof Error ? error.message : String(error)}`;
}

// Returns the exit code. The database is opened only once the input is valid.
export async function runAdminCreate(
  env: Env,
  openDb: () => { db: Db; close: () => Promise<void> },
  hasher: PasswordHasher,
  io: AdminCreateIo,
): Promise<number> {
  let input: ReturnType<typeof readInput>;
  try {
    input = readInput(env);
  } catch (error) {
    io.error((error as Error).message);
    return 1;
  }

  const { db, close } = openDb();
  try {
    io.log(await createAdmin(db, hasher, input));
    return 0;
  } catch (error) {
    io.error(errorMessage(error));
    return 1;
  } finally {
    await close();
  }
}

if (import.meta.main) {
  process.exitCode = await runAdminCreate(
    process.env,
    () => {
      const db = drizzle(process.env.DATABASE_URL!);
      return { db, close: () => db.$client.end() };
    },
    new PasswordHasher(),
    console,
  );
}
