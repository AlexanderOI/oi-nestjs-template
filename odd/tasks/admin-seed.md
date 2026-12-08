# Feature: admin-seed

A `bun run admin:create` script that creates the first admin user with the existing `admin` role.
Work on `main`, one commit, no push. The parent commits; workers never run git add/commit.

## Specs

- S1 Permissions: "Dejar el catálogo en código (Recomendado)" — no permission seeder, no permissions table. The `admin` role (seeded by `drizzle/20261206000918_add_roles/migration.sql`, `is_system = true`) keeps getting `ALL_PERMISSIONS` dynamically from `RoleRepository.accessOf()`. No change to roles, permissions or migrations.
- S2 Command: `bun run admin:create` runs `scripts/admin-create.ts` (package.json script `admin:create`). It is a script, never a migration (AGENTS.md: demo/admin users never go in migrations).
- S3 Input: "Variables ADMIN_EMAIL / ADMIN_NAME". `ADMIN_EMAIL` required (trimmed, lowercased, must be a valid email); `ADMIN_NAME` optional, default `Admin`; `ADMIN_USERNAME` optional, default the part of the email before `@`. Read only by the script from `process.env` (with `DATABASE_URL`), not added to `src/platform/config/env.validation.ts`.
- S4 Password: "Generada y mostrada una vez (Recomendado)". On creation the script generates a strong random password (node:crypto `randomBytes`, base64url, at least 24 chars), hashes it with `PasswordHasher` from `@nestjs/authentication` (the same hasher sign-up uses; no custom hashing), and prints it exactly once to stdout with a notice to change it via `POST /auth/change-password`. The password is never written to a file or logged anywhere else.
- S5 Create: when no user has that email, insert the user with `verified = true` and give it the `admin` role in one transaction; exit 0.
- S6 Idempotent: when a verified user with that email already exists, do not generate or print a password and do not change its password hash or other fields; only ensure it has the `admin` role (insert into `user_roles` on conflict do nothing) and print whether it was added or already present; exit 0. An existing user whose email is not verified is refused (exit 1, stderr, nothing written): anyone may sign up with the admin email before the script runs (review R1-001, L6).
- S7 Errors (exit 1, message on stderr, nothing written): `ADMIN_EMAIL` missing (print usage, e.g. `Usage: ADMIN_EMAIL=<email> [ADMIN_NAME=<name>] [ADMIN_USERNAME=<username>] bun run admin:create`), invalid email, username already taken by another user, `admin` role missing (message telling to run `bun run db:migrate` first).
- S8 Tests: `test/unit/scripts/admin-create.spec.ts` covers S5, S6 (second run: no duplicate rows, no password printed, hash unchanged), S7 (each error: exit 1 and no rows written). An e2e test proves the printed password signs in (`POST /auth/sign-in`) and the admin passes a route guarded with `@RequirePermission`. Follow the style of `test/unit/scripts/user-role.spec.ts` and `test/support/test-app.ts`.
- S9 Docs: `AGENTS.md` (Authorization section, where `bun run user:role` is mentioned) and README describe `admin:create`, its variables, and the deploy order `bun run db:migrate` then `ADMIN_EMAIL=... bun run admin:create`. Do not open or edit `.env.example` (blocked by safety policy).

## Tasks

- T1 S1-S9 — admin:create script, tests, docs — route: worker (context backstop) — commit: a7fd379, 8872ec7 (review fixes), 26b6f12 (node-postgres + normalization tests)

## Log

- L1 "Bien ahora quiero pasar a crea un seeder de permisos, un rol de admin con todos los permisos y un usuarios admin con el rol de admin, has un plan y lo reviso"
- L2 Answers: permisos "Dejar el catálogo en código (Recomendado)"; contraseña "Generada y mostrada una vez (Recomendado)"; datos "Variables ADMIN_EMAIL / ADMIN_NAME".
- L3 "Bien, has la implementacion"
- L4 Risk: item 2 (security: credentials, creating a user holding every permission) → independent verify.
- L5 Verify (gentle-ai-verify): S1-S9 pass. Findings fixed inline before commit: username/name now follow sign-up rules (`^[a-z0-9_]{3,30}$`, name ≤100) on creation; rollback test when the role insert fails; unexpected DB errors print the driver cause, not drizzle's message with query params (password hash). Mutation check: disabling the username rule fails 2 tests. Checks: tsc 0, lint 0 errors, unit 134/134, e2e 82/82.
- L6 Native review approved (review-fa895cfdf900f7c5) with advisories R1-001 (promoting an existing unverified account), R3-001/R3-002 (error sanitization proven only on PGlite / no-cause path). User: "Implementa". Fix: S6 refuses unverified existing users; errorMessage handles DrizzleQueryError (driver-independent wrapper) with and without cause.
- L7 Second native review (review-8d418405c1be3ed5) approved; advisory R3-1 (non-Error cause prints 'undefined') left as follow-up.
