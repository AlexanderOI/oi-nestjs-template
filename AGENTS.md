# AGENTS.md

## NestJS

This app's version of NestJS is likely newer than what you know. https://docs.nestjs.com/llms.txt indexes its documentation, with a markdown page per chapter.

The official NestJS agent skills are installed with `npx @nestjs/skills add --agent all`, which also updates them: the mistakes agents make in Nest apps, with recipes checked on the released packages. An agent loads a skill when a task matches it.

Nest has first-party packages for these, so check them before adding another library or writing your own:

- Databases: [`@nestjs/drizzle`](https://docs.nestjs.com/data/drizzle.md).
- OpenAPI: [`@nestjs/swagger`](https://docs.nestjs.com/openapi/introduction.md). WebSockets: [`@nestjs/websockets`](https://docs.nestjs.com/websockets/gateways.md).
- Sign-in: [`@nestjs/authentication`](https://docs.nestjs.com/security/authentication.md). Permissions: [`@nestjs/authorization`](https://docs.nestjs.com/security/authorization.md). Rate limiting: [`@nestjs/throttler`](https://docs.nestjs.com/security/rate-limiting.md).
- Configuration: [`@nestjs/config`](https://docs.nestjs.com/application/configuration.md). Caching: [`@nestjs/cache-manager`](https://docs.nestjs.com/data/caching.md). Health checks: [`@nestjs/terminus`](https://docs.nestjs.com/reliability/terminus.md). Events inside the app: [`@nestjs/event-emitter`](https://docs.nestjs.com/application/events.md).
- Email: [`@nestjs/mail`](https://docs.nestjs.com/application/mail.md). Files, S3 included: [`@nestjs/storage`](https://docs.nestjs.com/application/file-storage.md). Translations: [`@nestjs/i18n`](https://docs.nestjs.com/application/i18n.md).
- Retries, timeouts and circuit breakers: [`@nestjs/resilience`](https://docs.nestjs.com/reliability/resilience.md).
- Sending and receiving webhooks: [`@nestjs/webhooks`](https://docs.nestjs.com/http/webhooks.md).
- Queues: [`@nestjs/bullmq`](https://docs.nestjs.com/application/queues.md). Scheduled jobs: [`@nestjs/schedule`](https://docs.nestjs.com/application/task-scheduling.md).
- Language models, tools and agents: [`@nestjs/ai`](https://docs.nestjs.com/ai/overview.md). MCP servers: [`@nestjs/mcp`](https://docs.nestjs.com/mcp/overview.md).

Nest's packages are ESM only, and this project is ESM too: imports inside `src/` use the `#/` alias without an extension (`import { UserRepository } from '#/modules/user/user.repository'`, declared in `package.json` `imports`; Vitest maps it to `src/`), relative imports, if any, end in `.js`, `__dirname` doesn't exist (use `import.meta.dirname`), and tests run on Vitest, so mocks are `vi.fn()`, not `jest.fn()`.

In this project, `src/main.ts` creates the app and listens on `PORT` (3000 by default) and `src/app.module.ts` is the root module that imports the others. Unit tests are `*.spec.ts` files in `test/unit/`, mirroring `src/`, and e2e tests are `*.e2e-spec.ts` files in `test/`; Vitest runs them (`bun run test`, `bun run test:e2e`). The package manager is bun: use `bun install` / `bun add`, not npm.

When a task says how to test, follow it. When it says nothing, cover the behaviour you change with focused tests rather than adding broad e2e suites.

## Architecture

This repository is a template that new projects start from. Follow the patterns below so every project grows the same way; when a task needs something not covered here, copy the closest existing module.

### Folder structure

`src/` holds two kinds of code. `platform/` is infrastructure every project needs (configuration, database connection, queues, mail transport, health, logs, docs); it knows no business table, route or rule. `modules/` is the business, one folder per feature. Bootstrap files stay at the root of `src/`.

```
src/
  main.ts                  creates the app with createLogger(), listens on PORT
  configure-app.ts         helmet, CORS, trust proxy, OpenAPI docs, shutdown hooks; main.ts and tests both call it
  app.module.ts            root module: imports platform and feature modules, passes the relations to DatabaseModule
  schema.ts                every table, re-exported from each module's <feature>.schema.ts (drizzle-kit reads it)
  database.ts              relations and the Database type, built from schema.ts
  platform/                infrastructure; never imports modules/, schema.ts, database.ts or app.module.ts (lint enforces it)
    config/env.validation.ts every env var, validated at startup (add new ones here)
    database/              DatabaseModule.forRoot(relations), column helpers (utils/columns.ts: timestamptz), isUniqueViolation()
    errors/                AllExceptionsFilter: the single error body (global APP_FILTER)
    health/                GET /health (liveness) and GET /ready (database and Redis pings), @nestjs/terminus; ping timeouts in health.constants.ts
    logger/logger.ts       createLogger(nodeEnv): JSON without debug/verbose in production, text with every level elsewhere
    mail/                  mail transport (SMTP when SMTP_URL is set, otherwise logs), the `mail` queue: MailQueue, MailTemplates, MailJobs, MailProcessor
    openapi/               Swagger UI at /docs, JSON at /docs-json (off in production unless SWAGGER_ENABLED=true)
    queue/                 BullMQ on Redis: QueueModule (REDIS_URL, default job options, ENQUEUE_TIMEOUT_MS), workerProvider(), REDIS_CLIENT; utils/: addJob(), JobHandler, the readiness Redis client
    rate-limit/            global ThrottlerGuard (per user, or per IP for guests)
    utils/                 helpers shared by platform folders: withTimeout()
  modules/                 business, one folder per feature
    auth/                  sign-up/in, JWT + refresh tokens, email verification, password reset; auth.schema.ts (token tables)
      dto/ handlers/ mails/ stores/
    authorization/         permission catalog, PermissionPolicy, @RequirePermission(), AuthUser; utils/error-descriptions.ts (OpenAPI texts for X-Company-Id and company permissions)
    company/               companies, memberships (company.schema.ts), one CompanyController: /companies, /companies/mine; utils/slug.ts
    invitation/            POST /invitations/accept (InvitationController), InvitationService, InvitationRepository, the invitation email and invitation.schema.ts; InvitationModule and CompanyModule import each other with forwardRef
    member/                /users: the company's members (list, invite, roles, deactivate/reactivate, password reset) and pending invitations (list, resend, cancel); MemberRepository, no tables of its own
    permission/            GET /permissions: the company permission catalog with labels (PermissionController, no service or tables)
    role/                  /roles CRUD; RoleRepository: a user's roles and permissions; utils/escalation.ts (assertHolds, assertMayAssign); role.schema.ts (company roles, membership_roles)
    user/                  UserRepository: users only; user.schema.ts
drizzle/                   migrations: generated ones (never edited by hand) and custom ones (seeds, written by hand)
scripts/                   one-off CLI scripts (bun scripts/<name>.ts)
test/
  *.e2e-spec.ts            e2e tests through HTTP (Supertest)
  support/test-app.ts      createTestApp(): real AppModule on in-memory PGlite, emails in `mailbox`, queues as in-memory fakes (no Redis)
  support/e2e-helpers.ts   e2eHelpers(): signUp, platformAdmin, rows (table counts) shared by the e2e specs
  isolation.e2e-spec.ts    two companies: no route lists, reads or changes the other's data
  unit/                    *.spec.ts, mirroring src/ (unit/platform/..., unit/modules/...)
```

Where does new code go? If another project would need it unchanged (a connection, a transport, a cross-cutting guard or filter), it goes in `platform/`, configured from the outside and never reaching into a module. If it has its own tables, routes or business rules, it is a feature in `modules/`.

### Adding a feature

One folder per feature, `src/modules/<feature>/`:

- `<feature>.module.ts`, imported in `app.module.ts`.
- `<feature>.controller.ts`: HTTP only, validates input with DTOs and calls the service.
- `<feature>.service.ts`: business rules.
- `<feature>.repository.ts`: the only place with Drizzle queries; inject the database with `@InjectDrizzle() private readonly db: Database`. A write that spans repositories runs in one transaction: the service opens `db.transaction(async (tx) => ...)` and passes `tx` to repository methods that take one (`tx: Transaction`, or `db: Executor = this.db` when they also run alone; both types from `#/database`), as sign-up does with `UserRepository.create()` and `CompanyService.createPersonal()`. Never queue a job or call out inside the transaction: do it after it commits.
- `dto/`: class-validator DTOs (the global `ValidationPipe` uses `whitelist` and `transform`).
- `<feature>.schema.ts`: the feature's tables, if any.
- `mails/`: the feature's emails, if any.
- `utils/`: the feature's helpers that are not a provider (pure functions, shared constants), if any. Only the files above sit at the root of the module folder.

At most one controller and one repository per module folder. A second resource with its own routes (`/permissions` next to `/roles`) or its own tables (`invitations` next to `companies`) is a feature of its own: its own folder and module, depending on the other only through what it exports.

New tables go in the module's `<feature>.schema.ts`; export them from `src/schema.ts` (one `export *` line per module) and add relations in `src/database.ts`, then `bun run db:generate --name=<what_changed>`; review and commit the generated SQL. Schema files import each other and `platform/database/utils/columns` with relative `.js` paths, not `#/`: drizzle-kit and `bun scripts/` load them outside the app, where `#/` resolves to `dist/`. Cover the feature with an e2e test using `createTestApp()`.

Modules depend on each other only through what a module exports (the providers in its `exports`, its schema and types), never through another module's internals: `auth` calls `UserRepository` and `RoleRepository`, it does not query their tables. `platform/` never imports `modules/`; when infrastructure needs app data, the app passes it in (`DatabaseModule.forRoot(relations)` in `app.module.ts`).

### Code style

Code is written to be read by people first: blank lines separate the steps of a function, and comments are rare.

Comments in production code (`src/`, `scripts/`):

- None inside function bodies: name the variable or extract a function instead.
- None on constants, types, fields, decorators or short methods whose name already says it (no `/** ... */` on type fields).
- Only above a method, class or table whose business rule or library quirk the code cannot show (who may call it, what it must never reveal, why a row lock or a separate table), kept to a few lines. The rest of the explanation belongs in this file, `docs/guide.md` or the OpenAPI `description`.

Tests (`test/`) may comment more, to explain their setup and the scenario each case covers.

Blank lines inside a function:

- Before and after every multi-line `if`/`for`/`try` block, and after a guard (`if (...) return/throw`) that ends a step.
- A one-line guard stays right under the line whose value it checks (`const found = await ...; if (!found) return null;`).
- After a multi-line statement (a chained query, a multi-line call) when another statement follows.
- Between steps that do different things (read, check, write, notify), e.g. a transaction and the email sent after it.
- Before the final `return` of a function with more than two statements.
- Between top-level multi-line declarations (error bodies, option objects).

No trailing whitespace, and no blank line right after `{` or before `}`. `auth/auth.service.ts` and `auth/jwt-auth.provider.ts` are the reference.

### Migrations and seed data

- Generated migrations (`bun run db:generate --name=<what_changed>`) are never edited by hand once committed: change the schema and generate another one.
- Data every environment needs (system roles, lookup values) is seeded in a custom migration: `bun run db:generate --custom --name=seed_<what>` creates an empty `migration.sql` you write by hand (idempotent `INSERT ... ON CONFLICT DO NOTHING`). The old global `admin` role was seeded this way (the `INSERT` at the end of `drizzle/20261206000918_add_roles/migration.sql`); `drizzle/20261208222109_move_admin_role_to_platform_admin` (custom, data only) later turned its holders into platform admins and removed the global roles before `roles.company_id` became required. Test data and demo users never go in migrations.
- Migrations run as a release step, `bun run db:migrate` once per deploy before the new version starts, never at app boot: several instances would race to apply them. The e2e tests apply them to PGlite in `createTestApp()`.
- The Docker deploy (`Dockerfile`, `docker-compose.prod.yml`, `docs/guide.md` "Deploy (Docker on a VPS)") does this with the one-shot `release` service: `scripts/release.sh` (`bun run release`) migrates, then runs `admin:create` only when `ADMIN_EMAIL` is set (otherwise it logs a warning and exits 0); `app` starts only after it exits 0 (`service_completed_successfully`). Deploys go through `sh scripts/deploy.sh` (`bun run deploy`): it builds, runs the release step alone with `docker compose run --rm release` while the current app keeps serving, and only if that exits 0 runs `up -d` (which runs the release step again), so a failed release never stops the running version. Migrations therefore run while the previous version still serves: keep them compatible with it. Anything else that must run once per deploy before the new version goes in that script, idempotent and exiting non-zero on failure.

### Errors

Every error answers the same body, built by the global `AllExceptionsFilter` (`src/platform/errors/all-exceptions.filter.ts`, an `APP_FILTER`, so tests get it too):

```json
{ "statusCode": 409, "error": "Conflict", "message": "Email or username already registered", "code": "optional_machine_code" }
```

- `message` is a string, or the list of messages for a validation 400.
- `code` is optional and stable, for clients to branch on: `missing_credentials` (401 without a token, from `@nestjs/authentication`'s `errorCode`), `email_not_verified` (403 at sign-in). Add one with `throw new ForbiddenException({ message: '...', code: 'my_code' })`.
- Throw Nest's `HttpException`s (`NotFoundException`, `ConflictException`, ...) from services and controllers. Anything else is logged and answered `500 { statusCode: 500, error: 'Internal Server Error', message: 'Internal server error' }`, never with its details.
- Repositories never throw HTTP exceptions: they throw a domain error (`DuplicateUserError` in `src/modules/user/user.errors.ts`) and the service maps it to the HTTP one.
- The only exception: a failed `/ready` keeps Terminus's own 503 body (`HealthCheckFilter`), which says which check is down.

### OpenAPI

`@nestjs/swagger`, set up by `setupOpenApi()` (`src/platform/openapi/openapi.ts`) from `configureApp()`: Swagger UI at `/docs`, the document at `/docs-json`, with bearer auth. On everywhere except `NODE_ENV=production`, where `SWAGGER_ENABLED=true` turns it on. Both are served outside Nest's router, so they need no `@Public()` and no token.

The Swagger CLI plugin (`nest-cli.json`) reads DTO types and class-validator rules at `nest build` in `*.dto.ts` files, so DTOs need no `@ApiProperty()` (add one only for what types can't say: a format, an enum, a union, a description). Vitest doesn't run the plugin: in tests the document lists the routes but not the DTO schemas. A `PickType()`/`OmitType()` DTO imports them from `@nestjs/swagger`, not `@nestjs/mapped-types`, or the document loses its fields.

Every endpoint is documented; a new one gets:

- its controller's tag (`@ApiTags('<feature>')`) and `@ApiOperation({ summary })`, plus a `description` only for what isn't obvious (rate limits, env flags, what a 202 means, which tokens stop working);
- its success response with the status it really answers and a response class for the body (`@ApiOkResponse({ type: NoteResponseDto })`, a `*-response.dto.ts` in the module's `dto/`, mirroring what the service returns; annotate the handler's return type with it so the compiler checks it), or `@ApiNoContentResponse()` / `@ApiAcceptedResponse()`;
- its error responses as the route really answers them, with `@ApiErrorResponse(status, description)` (`#/platform/openapi/api-error-response`, the `ErrorResponse` body): 400 when it validates a body, 401 when it needs a token, 403/404/409 from its rules, 429 (every route not under `@SkipThrottle()`). Reuse the shared descriptions: the generic ones (`NO_TOKEN`, `GLOBAL_LIMIT`, `VALIDATION_FAILED`, `EMAIL_NOT_QUEUED`, `tooManyRequests()`) from `#/platform/openapi/error-descriptions`, the company ones (`NO_COMPANY`, `BAD_ID`, `forbidden()`) from `#/modules/authorization/utils/error-descriptions`; keep only a module's own texts local;
- `@ApiBearerAuth()` when it requires a token (not on `@Public()` routes).

The document's title, description and version are `API_INFO` in `src/configure-app.ts`, passed to `setupOpenApi()` and to `scripts/openapi-export.ts`; `platform/openapi/` holds no app text. `createOpenApiDocument()` (`src/platform/openapi/openapi.ts`) builds the document for both `/docs-json` and `docs/openapi.json`. That file is committed and generated, never edited by hand: `bun run openapi:export` (it runs `nest build`, then `node scripts/openapi-export.ts`: bun doesn't resolve the `#/*` imports of `dist/`) regenerates it without a database, Redis or `.env`; commit it with the change. `bun run openapi:check` (or `openapi:export -- --check`) exits 1 when it is stale, and `test/openapi.e2e-spec.ts` fails when it no longer lists the app's routes, tags, summaries, status codes and bearer auth.

### Authentication

`@nestjs/authentication` with a global guard: **every route requires a bearer access token** unless it is marked `@Public()`.

- Endpoints live in `src/modules/auth/auth.controller.ts` under `/auth`: `sign-up`, `sign-in`, `refresh`, `sign-out`, `sign-out-all`, `me`, `verify-email`, `verify-email/resend`, `forgot-password`, `reset-password`, `change-password`, `change-email`, `change-email/confirm`.
- `POST /auth/change-email` (password + a 24 h link to the new address, one `email-change` row in `email_tokens` per user, replaced under a user row lock and deleted by `change-password` and `sign-out-all`; a taken address answers the same 202 without sending) and `POST /auth/change-email/confirm` (signed in as the requester: sets the email verified, notifies the old address with no link, bumps `tokenVersion`, revokes refresh tokens and returns a new pair to the confirming request; pending invitations to the new email are not auto-accepted, and the account's `invited` memberships are deleted in the same transaction, leaving their invitations pending to the old address).
- Access token: JWT signed with `JWT_SECRET`, 15 minutes. Refresh token: 30 days, stored in the database (`DrizzleRefreshTokenStore`).
- Get the signed-in user with `@CurrentUser() user: AuthUser` (`#/modules/authorization/auth-user`); it carries `isPlatformAdmin`, `platformPermissions`, and for the request's company (`X-Company-Id`, see Authorization) `companyId`, `roles` and `permissions` (null and empty without the header).
- Changing the password or signing out everywhere bumps `users.tokenVersion`, which invalidates older access tokens.
- `REQUIRE_EMAIL_VERIFICATION=true` refuses sign-in until the email is verified.
- `SIGNUP_ENABLED=false` (default `true`) answers `POST /auth/sign-up` with 403 `signup_disabled`.
- Sign-up creates, in the same transaction, the user's personal company (named after the username, slug from it with a `-2`, `-3`… suffix when taken), its system `Admin` role and an active membership with it.

Do not write a custom guard, JWT logic or password hashing: extend what is in `src/modules/auth/`.

### Authorization

`@nestjs/authorization`, **deny by default**: a non-public route that declares no permission answers 403.

1. Add the module's actions to the catalog in `src/modules/authorization/permissions.ts`. Permissions inside a company (almost all of them) go in `COMPANY_PERMISSIONS`; `PLATFORM_PERMISSIONS` (`companies.*`) is only for what the platform admin does across companies:
   ```ts
   export const COMPANY_PERMISSIONS = {
     company: ['edit'],
     users: ['view', 'create', 'edit', 'delete'],
     roles: ['view', 'create', 'edit', 'delete'],
     invoices: ['view', 'create'], // new
   } as const;
   ```
   Give every company permission an English label in `COMPANY_PERMISSION_LABELS` (and a new module one in `COMPANY_MODULE_LABELS`), next to the catalog: `GET /permissions` shows them, and a permission without a label does not compile.
2. Guard each route; every listed permission is required. A company permission is checked in the request's company, so the client sends `X-Company-Id`; without it the route answers 400 `company_required` (`@RequirePermission` also documents the header in OpenAPI). Platform permissions need no header:
   ```ts
   @RequirePermission('invoices.view')
   @Get()
   findAll() {}
   ```
3. Routes any signed-in user may call (their own account, profile) use `@Can.Anyone()` from `@nestjs/authorization`.

Roles are rows in `roles` and belong to a company (`roles.company_id`, names unique per company); queries about them live in `RoleRepository` (`src/modules/role/`), never in `UserRepository`. `/roles` manages them with `roles.*` permissions and `/users` assigns them to members with `users.*`; nobody grants, changes or removes a permission they do not hold (403 `permission_escalation`: a role's current and new permissions must both be among `user.permissions`, and the `Admin` role moves only at the hands of one of its holders or the platform admin), and the system `Admin` role is read-only (403 `system_role_readonly`). `JwtAuth` (`src/modules/auth/jwt-auth.provider.ts`) builds the `AuthUser` on every request with at most two sequential queries: the user with its `is_platform_admin` flag (`UserRepository.findTokenOwner()`), and only for a valid token (the user exists, its `ver` matches) that sends `X-Company-Id`, the access in that company (`RoleRepository.companyAccess()`, one join of company, membership, roles and permissions). Keep this path at that cost. The header must be a single UUID (else 400 `invalid_company_id`) and is lowercased, so `AuthUser.companyId` compares equal to ids from the database and path params; the membership must be `active` and the company active, else 403 `not_a_member` (also answered for an unknown company, so a non-member learns nothing) or `company_inactive` (only to a member). Roles are stored with their permissions in `role_permissions`; stored permissions outside the company catalog are ignored. A member gets roles through `membership_roles`, whose composite foreign keys keep every role inside the membership's company; a system role (`roles.is_system`, the company's `Admin`) holds every company permission, computed, not stored. A user with `users.is_platform_admin` has every platform permission, and every company permission in any active company, member or not. `bun run user:role` only explains that roles are per company; members get them with `PUT /users/:userId/roles`.

### Companies

`src/modules/company/`. `POST /companies` (any signed-in user, no `X-Company-Id`) creates a company, its system `Admin` role and the caller's active membership with it, in one transaction. `MAX_COMPANIES_PER_USER` (default 10) counts the companies the user created (`companies.created_by`, the personal one included) and answers 403 `company_limit_reached` past it; the count runs after `SELECT ... FOR UPDATE` on the creator's `users` row, so concurrent creates by one user queue and cannot exceed it. The platform admin has no limit and may send `adminEmail`: the company's Admin is then invited, and the platform admin does not become a member. Slugs are 3-50 lowercase letters, digits and inner hyphens: a taken explicit slug is 409 `slug_taken`, a derived one gets the next free suffix (`INSERT ... ON CONFLICT DO NOTHING`, retried). `PATCH /companies/:id` needs `company.edit` with `X-Company-Id` equal to `:id` (else 403 `company_mismatch`). `GET /companies/mine` lists the caller's active memberships in active companies. The platform admin lists (`GET /companies`, cursor `after`), reads, deactivates and reactivates companies.

Invitations (`src/modules/invitation/`): `InvitationService.invite(companyId, email, invitedBy, roleIds?, grantor?)` is the entry point for other modules (`POST /users` calls it with the caller as `grantor`). It stores only the SHA-256 hash of a random token (72 h), replaces the pending invitation of the same company and email (its link stops working; a unique partial index on `(company_id, email) WHERE accepted_at IS NULL` keeps one per pair even under concurrent invites, and emails are stored lowercased), gives an existing account an `invited` membership, keeps the role ids on the invitation (granted on acceptance, those still in the company), and queues the `invitation` email with a `jobId` hashed from the link. `POST /invitations/accept` (optional bearer token, 10 per minute) checks the token first: unknown, used, expired, replaced, or of a deactivated company is the same 400 `invalid_invitation`. A new email needs `password` (400 `password_required`) and gets a verified account, no personal company, and a token pair; an existing account must be signed in as that email (401 `sign_in_required`, 403 `invitation_email_mismatch`) and only gets its membership activated. The claim is one conditional `UPDATE ... WHERE accepted_at IS NULL AND expires_at > now()` in the acceptance transaction, so a token is used once. `InvitationService.page()` lists pending invitations with the same fields whether or not the email has an account, and `InvitationService.cancel(companyId, invitationId, grantor)` (`DELETE /users/invitations/:invitationId`) locks company, invitation, then roles, checks `assertMayAssign()` on the roles it drops, and deletes the invitation and only an `invited` membership; `InvitationService.resend()` (`POST /users/invitations/:invitationId/resend`, expired ones included) does the same checks and replaces the token. An `invited` membership is not a member: `MemberRepository` never returns it (`GET /users`, `/users/:userId` and its actions answer 404), so invitations with and without an account look the same; confirming an email change calls `InvitationService.dropInvitedMemberships()` in its transaction.

The first admin is created by a script, never by a migration: `ADMIN_EMAIL=<email> [ADMIN_NAME=<name>] [ADMIN_USERNAME=<username>] bun run admin:create` (`scripts/admin-create.ts`, reads `DATABASE_URL`). `ADMIN_NAME` defaults to `Admin`, `ADMIN_USERNAME` to the part of the email before `@`; both follow the sign-up rules (username `^[a-z0-9_]{3,30}$`, name up to 100 characters), so an email like `ana.lopez@...` needs `ADMIN_USERNAME`. It creates a verified platform admin (`is_platform_admin`) and prints a generated password once, to change with `POST /auth/change-password`; for an existing email whose address is verified it only sets `is_platform_admin` (an unverified one is refused: anyone may sign up with that email first), leaving the password and the rest of the account as they are. It needs the migrated `users.is_platform_admin` column, so on deploy run `bun run db:migrate` first, then `ADMIN_EMAIL=... bun run admin:create`. These variables are read only by the script, not declared in `env.validation.ts`.

### Scoping a module by company

Almost every business table belongs to a company. To add one (say `invoices`):

1. The table has `companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' })`. A table that points at another company-owned row carries `company_id` in that foreign key too (a composite key to a `unique(id, company_id)`), as `membership_roles` does with `roles` and `memberships`: the database then refuses a row that mixes two companies.
2. Every repository method that reads or writes company-owned rows takes `companyId` as a required argument (never optional, never read from a request) and filters on it, writes and lookups by id included: `findById(companyId, id)`, not `findById(id)`. The exceptions are deliberate and few: `RoleRepository.memberCompanies(userId)` (the caller's own memberships), `InvitationRepository.findPending(tokenHash)` (the token tells which company), and the platform admin's cross-company listing.
3. Routes use company permissions (`COMPANY_PERMISSIONS`, `@RequirePermission('invoices.view')`), so the client sends `X-Company-Id` and the service passes `user.companyId` (never a body or query field) to the repository. When the path names a company too, compare it with `user.companyId` (as `PATCH /companies/:id` does, 403 `company_mismatch`).
4. Cover it in `test/isolation.e2e-spec.ts` (or a spec built the same way): two companies A and B, each with an Admin, a member with a custom role and data of its own; for every new route assert that A's users with `X-Company-Id` B get the same 403 `not_a_member` as for an unknown company, that A's ids in B's routes answer 404, and that row counts and B's rows are unchanged afterwards. New member or role routes go in its `users` and `roles` blocks. The shared `e2eHelpers()` (`test/support/e2e-helpers.ts`) gives `signUp`, `platformAdmin` and `rows`.

Companies come from sign-up (off with `SIGNUP_ENABLED=false`) and `POST /companies` (up to `MAX_COMPANIES_PER_USER`). Members join through `InvitationService.invite(companyId, email, invitedBy, roleIds?, grantor?)`, which refuses roles of another company (400 `invalid_roles`); never insert memberships from another module.

Anything that grants permissions, roles or members' access follows the rules of `src/modules/role/` and `src/modules/member/`:

- Reuse `assertHolds()` (permissions set on or removed from something) and `assertMayAssign()` (roles given or taken, including the `Admin` rule) from `src/modules/role/utils/escalation.ts`, on the roles read with `RoleRepository.lockForGrant()` in the same transaction; never re-check permissions inline.
- Call `InvitationService.invite()` from a request with the caller as `grantor` (`AuthUser` fits `Grantor`): it then checks both the roles given and the ones the replaced pending invitation drops, so re-inviting leaves no escalation hole. Without `grantor` no escalation is checked: leave it out only where no caller's grant is involved (the platform admin's `adminEmail` calls `InvitationService.create()` inside its own company-creation transaction instead).
- Anything that can remove an active Admin (its role, its membership) locks in this order inside one transaction: the company row (`RoleRepository.lockCompany()`), then the membership (`MemberRepository.lockStatus()`), then the roles (`lockForGrant()`/`lockForUpdate()`), and checks `MemberRepository.otherActiveAdmins()` after locking (409 `last_admin`). Another order risks deadlocks with `MemberService` and `InvitationService`.
- Deactivating a membership (`memberships.status = 'disabled'`) never bumps `users.tokenVersion`: that would sign the user out of every company. Access ends because `JwtAuth` checks the membership on every request with `X-Company-Id`.
- Members routes refuse to act on the caller (403 `self_action_forbidden`): their own account goes through `/auth/*`.

### Sending email

`@nestjs/mail`, sent from the `mail` queue, never during the request. Without `SMTP_URL` emails are only logged; in tests the queue runs at once and they land in `mailbox`.

1. Write the email as a provider in `src/modules/<feature>/mails/<name>.mail.ts`:
   ```ts
   @Injectable()
   export class WelcomeMail implements Mailable<{ name: string }> {
     render({ name }: { name: string }) {
       return { subject: 'Welcome', html: html`<p>Hi ${name}</p>` };
     }
   }
   ```
2. Register it in the feature module's `providers`, import `MailModule`, and register it as a template once, in the constructor of the provider that sends it: `templates.register('welcome', WelcomeMail)` (`MailTemplates`). The job stores only the key, so the data has to be plain JSON.
3. Inject `MailQueue` and queue it (never inject `Mailer` to send directly):
   ```ts
   await this.mails.send(WelcomeMail, { to: user.email, data: { name: user.name } }, { jobId });
   ```
   `jobId` is optional: a job whose id is still kept in Redis is not added again, so a retried request does not send twice. Build it from what makes the email unique, never from a secret (`linkMailJobId()` in `src/modules/auth/mails/mail-job-id.ts` hashes the link). No `:` in ids.

`MailJobs` sends with one attempt per run; BullMQ retries a transport error, and an unregistered template fails the job for good (`UnrecoverableError`). Queuing fails only when Redis does not take the job: with Redis down BullMQ's `add()` never settles, so `MailQueue.send()` gives up after `ENQUEUE_TIMEOUT_MS` (3 s, `src/platform/queue/queue.constants.ts`, applied by `addJob()` in `src/platform/queue/utils/enqueue.ts`) and rejects. Decide per endpoint whether the request still succeeds (sign-up and forgot-password log it) or fails (resend-verification answers 500). The timed-out job may still be added once Redis is back, which is why jobs are idempotent and keyed by `jobId`.

Always use the `html` tag: it escapes the interpolated values. See `src/modules/auth/mails/` and `src/modules/auth/handlers/` for working examples.

### Queues

`@nestjs/bullmq` on Redis (`docker-compose.yml`, `REDIS_URL`). `QueueModule` (`src/platform/queue/`) sets the connection and the default job options for every queue: 5 attempts, exponential backoff from 1 s, completed jobs kept 24 h (max 1000), failed ones 7 days (max 5000). The `mail` queue is the working example. A queue that needs other options passes them as `BullModule.registerQueue({ name, defaultJobOptions })`, spreading `DEFAULT_JOB_OPTIONS`: the `mail` queue (`MAIL_JOB_OPTIONS`, `src/platform/mail/mail.constants.ts`) makes 8 attempts with exponential backoff from 30 s (retries for 63.5 min, so it rides out an SMTP outage of about an hour) and keeps failed jobs 24 h, since their data holds verification and reset links with live tokens. `MailProcessor` logs each failed attempt as a warning and the final failure (attempts exhausted or `UnrecoverableError`) as an error, with the job id and template, never the recipient or the data.

To add a queue `reports`:

1. `src/modules/reports/reports.constants.ts`: `export const REPORTS_QUEUE = 'reports';`. In the feature module: `BullModule.registerQueue({ name: REPORTS_QUEUE })`.
2. The producer: inject `@InjectQueue(REPORTS_QUEUE) queue: Queue<ReportJobData>` and `@Inject(ENQUEUE_TIMEOUT_MS) timeoutMs: number` (import `QueueModule` in the feature module), and add with `addJob(queue, name, data, { jobId }, timeoutMs)` (`#/platform/queue/utils/enqueue`; `ENQUEUE_TIMEOUT_MS` from `#/platform/queue/queue.constants`), never a bare `queue.add()`: with Redis down that never settles and the request would hang; `addJob()` rejects after the timeout instead. Job data is plain JSON (ids, not entities or classes); a fixed `jobId` makes adding idempotent, also when a timed-out add completes later. E2e tests can shorten the timeout with `overrides: [{ provide: ENQUEUE_TIMEOUT_MS, useValue: 50 }]`.
3. The job logic: `ReportJobs implements JobHandler<ReportJobData>` (`#/platform/queue/utils/job-handler`), a plain provider with `handle(job)`. Throw to retry; throw `UnrecoverableError` (bullmq) when retrying cannot help. Jobs may run more than once: make them idempotent.
4. The worker: `src/modules/reports/reports.processor.ts`, `@Processor(REPORTS_QUEUE) class ReportsProcessor extends WorkerHost` whose `process(job)` returns `this.jobs.handle(job)`. Register it as `workerProvider(ReportsProcessor)`, never as the class itself, so `QUEUE_WORKERS=false` starts no worker.
5. Tests: add `{ name: REPORTS_QUEUE, handler: ReportJobs }` to the app's queues in `test/support/test-app.ts` (`appQueues`); e2e tests then get a `FakeQueue` that runs the real `handle()` at once, in `queues[REPORTS_QUEUE]` (`jobs`, `completed()`, `failed()`). Unit-test `ReportJobs` directly. A test can add its own queue with `createTestApp({ queues: [{ name, handler }] })`.

Workers run in the API process while `QUEUE_WORKERS=true` (default). Set it to `false` for API-only instances and run worker instances from the same image with it `true`: both need `REDIS_URL`. Every registered queue (and worker) connects to Redis when the app boots and keeps reconnecting while it is down; the app still starts, `/ready` reports it. With Redis down, a worker also makes shutdown slower (its close waits on its connections): leave room for that in the kill grace period. Redis in production must use `maxmemory-policy noeviction`, as in `docker-compose.yml`. It must also require authentication (a password in `REDIS_URL`, `rediss://` for TLS) and never be publicly reachable: mail jobs carry verification and reset links with live tokens, kept until the job is removed (24 h after it completes or fails). `docker-compose.yml` binds Redis and PostgreSQL to `127.0.0.1` for the same reason.

`bun run test:smoke` (`test/redis.smoke-spec.ts`, `vitest.config.smoke.ts`) runs the app with real queues and workers on the Redis at `REDIS_URL` (default `redis://localhost:6379`; start it with `bun run db:up`): sign-up email sent by the worker, `jobId` dedupe, retries then failure, SIGTERM finishing the active job. It is opt-in, not part of `test` or `test:e2e`, fails when Redis is not reachable, and uses a random BullMQ prefix whose keys it deletes, so it does not disturb other apps on the same Redis. Run it after changing queue code.

### Configuration

Every env var is declared and validated in `src/platform/config/env.validation.ts`; the app refuses to start with an invalid one. Read them with `ConfigService<EnvironmentVariables, true>` and `config.get('NAME', { infer: true })`, never with `process.env` inside `src/` (the one exception is the logger in `main.ts`, created before `ConfigService` exists).

Logs: `createLogger(nodeEnv)` (`src/platform/logger/logger.ts`) builds the app's `ConsoleLogger`. In production it writes JSON lines with `log`, `warn`, `error`, `fatal`; elsewhere readable text that also keeps `debug` and `verbose`. Both mask `password`, `authorization`, `refreshToken` and `token` in logged objects (never in string messages: don't interpolate secrets). Use `new Logger(MyClass.name)` in classes.

Health and shutdown: `/ready` pings the database and Redis, each with a 3 s timeout (`DATABASE_PING_TIMEOUT_MS` and `REDIS_PING_TIMEOUT_MS` in `src/platform/health/health.constants.ts`); a failure is logged and its reason goes in the 503 body. `/health` checks neither. On SIGTERM the queue workers first finish their running jobs and stop; then Terminus switches `/health` and `/ready` to 503 `{ "status": "shutting_down" }` and waits `SHUTDOWN_DELAY_MS` (default 0) before Nest closes the HTTP server, the queues, Redis and the database, so the load balancer stops routing traffic first (jobs added meanwhile wait in Redis for another worker). In production set `SHUTDOWN_DELAY_MS` above the load balancer's health-check interval (e.g. `15000`), and the orchestrator's kill grace period above it plus the longest job.

App-wide HTTP setup (middleware, CORS, global settings) goes in `src/platform/configure-app.ts`, never only in `main.ts`: the e2e tests don't run `main.ts`. Browser origins allowed by CORS are listed in `CORS_ORIGINS` (comma separated), each a bare origin as the browser sends it: `https://app.example.com` or `http://localhost:5173`, no path, no trailing slash (the app refuses to start otherwise).
