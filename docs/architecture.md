# Architecture

How the code is organized and how to add to it. The rules every task must follow are in [AGENTS.md](../AGENTS.md); this file holds the details and recipes behind them. Access control has its own file, [access-control.md](access-control.md), and queues and email theirs, [background-jobs.md](background-jobs.md). What the API does (routes, limits, error codes) is in [guide.md](guide.md).

## Contents

- [Folder structure](#folder-structure)
- [Where new code goes](#where-new-code-goes)
- [Adding a feature](#adding-a-feature)
- [Repositories and transactions](#repositories-and-transactions)
- [Recording an action](#recording-an-action)
- [Pagination](#pagination)
- [Files](#files)
- [Tables and migrations](#tables-and-migrations)
- [Errors](#errors)
- [OpenAPI](#openapi)
- [Code style](#code-style)

## Folder structure

`src/` holds two kinds of code. `platform/` is infrastructure every project needs (configuration, database connection, queues, mail transport, health, logs, docs); it knows no business table, route or rule. `modules/` is the business, one folder per feature. Bootstrap files stay at the root of `src/`.

```
src/
  main.ts                  creates the app with createLogger(), listens on PORT
  configure-app.ts         helmet, CORS, cookie-parser, the JSON body parser, trust proxy, OpenAPI docs, shutdown hooks; main.ts and tests both call it, creating the app with APP_OPTIONS (no urlencoded parser)
  app.module.ts            root module: imports platform and feature modules, passes the relations to DatabaseModule
  schema.ts                every table, re-exported from each module's <feature>.schema.ts (drizzle-kit reads it)
  database.ts              relations, and the Database, Transaction and Executor types, built from schema.ts
  platform/                infrastructure; never imports modules/, schema.ts, database.ts or app.module.ts (lint enforces it)
    config/env.validation.ts every env var, validated at startup (add new ones here)
    database/              DatabaseModule.forRoot(relations), column helpers (utils/columns.ts: timestamptz), isUniqueViolation() (errors.ts)
    errors/                AllExceptionsFilter: the single error body (global APP_FILTER)
    health/                GET /health (liveness) and GET /ready (database and Redis pings), @nestjs/terminus; ping timeouts in health.constants.ts
    logger/logger.ts       createLogger(nodeEnv): JSON without debug/verbose in production, text with every level elsewhere
    mail/                  mail transport (SMTP when SMTP_URL is set, otherwise logs), the `mail` queue: MailQueue, MailTemplates, MailJobs, MailProcessor
    openapi/               Swagger UI at /docs, JSON at /docs-json, ApiErrorResponse, shared error descriptions
    queue/                 BullMQ on Redis: QueueModule, workerProvider(), REDIS_CLIENT; utils/: addJob(), JobHandler, the readiness Redis client
    rate-limit/            global ThrottlerGuard (per user, or per IP for guests)
    storage/               @nestjs/storage: the public and private disks (storage.config.ts: local or R2), @UploadFile(), discardOnError(), file-types.ts, FilesController (serves the local disks)
    utils/                 helpers shared by platform folders: withTimeout()
  modules/                 business, one folder per feature
    audit/                 the audit log: audit-actions.ts (the catalog), AuditService.record() and its listener, /audit-logs; audit.schema.ts
    auth/                  sign-up/in, JWT + refresh tokens, email verification, password reset, email change; auth.schema.ts (token tables)
      refresh-cookie.interceptor.ts  moves the refresh token to the refresh_token cookie, clears it, checks Origin when reading or setting it
      decorators/          @UsesRefreshCookie(mode), @RefreshCookie()
      utils/               refresh-cookie.ts (cookie name, options, set/clear/read), avatar.ts
      dto/ handlers/ mails/ stores/
    authorization/         permission catalog, PermissionPolicy, @RequirePermission(), AuthUser; utils/error-descriptions.ts
    company/               companies, their slug history (company_slugs) and memberships (company.schema.ts), /companies (leaving one included); utils/: slug.ts, logo.ts, company-in-path.ts
    invitation/            POST /invitations/accept, InvitationService, InvitationRepository, the invitation email, utils/invitation-sorts.ts (the list's sort fields, shared with member's DTO); InvitationModule and CompanyModule import each other with forwardRef
    member/                /users: the company's members and pending invitations; MemberRepository, no tables of its own
    permission/            GET /permissions: the company permission catalog with labels (no service or tables)
    role/                  /roles; RoleRepository: a user's roles and permissions; utils/escalation.ts; role.schema.ts
    user/                  UserRepository: users only; user.schema.ts
drizzle/                   migrations: generated ones (never edited by hand) and custom ones (seeds, written by hand)
scripts/                   one-off CLI scripts (bun scripts/<name>.ts)
test/
  *.e2e-spec.ts            e2e tests through HTTP (Supertest)
  support/test-app.ts      createTestApp(): real AppModule on in-memory PGlite, emails in `mailbox`, queues as in-memory fakes (no Redis)
  support/e2e-helpers.ts   e2eHelpers(): signUp, platformAdmin, rows (table counts) shared by the e2e specs
  isolation.e2e-spec.ts    two companies: no route lists, reads or changes the other's data
  unit/                    *.spec.ts, mirroring src/ (unit/platform/..., unit/modules/..., unit/scripts/...)
```

## Where new code goes

If another project would need it unchanged (a connection, a transport, a cross-cutting guard or filter), it goes in `platform/`, configured from the outside and never reaching into a module. If it has its own tables, routes or business rules, it is a feature in `modules/`.

When infrastructure needs app data, the app passes it in: `DatabaseModule.forRoot(relations)` in `app.module.ts`.

## Adding a feature

One folder per feature, `src/modules/<feature>/`. Copy the closest existing module.

At the root of the folder:

- `<feature>.module.ts`, imported in `app.module.ts`.
- `<feature>.controller.ts`: HTTP only, validates input with DTOs and calls the service.
- `<feature>.service.ts`: business rules.
- `<feature>.repository.ts`: the only place with Drizzle queries (see [Repositories and transactions](#repositories-and-transactions)).
- `<feature>.schema.ts`: the feature's tables, if any.
- `<feature>.errors.ts`: the domain errors its repository throws, if any (`user.errors.ts`).
- `<feature>.types.ts`: type declarations, if any (`auth.types.ts` augments `@nestjs/authentication`).
- A provider, decorator or policy the module exports or registers, one per file, when it is part of what the module is (`auth/jwt-auth.provider.ts`, `authorization/permission.policy.ts`, `authorization/require-permission.decorator.ts`).

In subfolders:

- `dto/`: class-validator DTOs and `*-response.dto.ts` (the global `ValidationPipe` uses `whitelist`, `forbidNonWhitelisted` and `transform`: a body or query field the DTO does not declare answers 400 `property <name> should not exist`).
- `mails/`: the feature's emails, if any.
- `utils/`: helpers that are not a provider (pure functions, shared constants), including those other modules import (`role/utils/escalation.ts`, `company/utils/slug.ts`, `user/utils/username.ts`).
- `decorators/`: decorators other modules apply, one per file (`user/decorators/username.decorator.ts`, the username rule DTOs share), never declared inside a DTO file.
- A folder for a group of providers of one kind when there are several (`auth/handlers/`, `auth/stores/`).

At most one controller and one repository per module folder. A second resource with its own routes (`/permissions` next to `/roles`) or its own tables (`invitations` next to `companies`) is a feature of its own: its own folder and module, depending on the other only through what it exports.

Modules depend on each other only through what a module exports (the providers in its `exports`, its schema and types), never through another module's internals: `auth` calls `UserRepository` and `RoleRepository`, it does not query their tables.

Cover the feature with an e2e test using `createTestApp()`. A company-scoped feature also follows [Scoping a module by company](access-control.md#scoping-a-module-by-company).

## Repositories and transactions

- Inject the database with `@InjectDrizzle() private readonly db: Database` (`#/database`).
- Only repositories run queries (and `auth/stores/`, the token stores `@nestjs/authentication` calls). Services never touch Drizzle beyond opening a transaction.
- A write that spans repositories runs in one transaction: the service opens `db.transaction(async (tx) => ...)` and passes `tx` to repository methods that take one (`tx: Transaction`, or `db: Executor = this.db` when they also run alone; both types from `#/database`). Sign-up does this with `UserRepository.create()` and `CompanyService.createPersonal()`.
- Never queue a job or call out inside the transaction: do it after it commits.
- Repositories throw domain errors, never HTTP exceptions (see [Errors](#errors)). `isUniqueViolation()` (`#/platform/database/errors`) tells a unique-constraint error apart.

## Recording an action

The audit log (`src/modules/audit/`) records what members, admins and users change; [guide.md](guide.md#audit-log) lists what is recorded and what is not. Record every action a new module adds:

1. Add it to the `AuditAction` enum in `audit-actions.ts` and give it its English description, which users read and each record stores, in `AUDIT_DESCRIPTIONS` (a missing one does not compile). An action on the caller's own account also goes in `OWN_ACCOUNT_ACTIONS` and is recorded with `companyId: null`, so no company sees it. Always pass the enum member, never its string.
2. Import `AuditModule` and call `AuditService.record({ action, userId, companyId, entityId, before, after })` after the transaction commits, only when something changed, and before queueing an email or calling out, which may fail. It returns nothing and never throws: do not await it.

`before` is null when something was created and `after` when it was deleted; when both are given and equal, nothing is recorded. Pass explicit public fields, never a row: no password, hash or token (sensitive keys are removed as a safety net, not as the filter), and nothing the company may not see, such as whether an invited email has an account. Record a user's email only as a top-level `email` of an existing action that has one: deleting the account clears those (`AuditRepository.forgetEmails()`), so extend it when a new action records an email.

## Pagination

Every paginated list uses `src/platform/pagination/`: newest first by default, a `sort` among the list's fields, an optional `q` search, cursor and page number both. The cursor (`after`, `nextCursor`) is always the id of the last item, whatever the sort.

- **Query**: a DTO in the module's `dto/` extending `PaginationQuery(fields, { q })` (`pagination-query.dto.ts`): `limit`, `after`, `page`, `sort` and `q`. `fields` are the sortable fields (`createdAt` is always one); `sort=name` is ascending, `sort=-name` descending, default `-createdAt`, anything else 400. `q` is trimmed, up to 100 characters, described by the `q` text (what it searches); `{ q: false }` leaves it out for a list with nothing to search. Filters go on the subclass: `class ListMembersQueryDto extends PaginationQuery(MEMBER_SORTS, { q: '...' })` adds `status`. `PaginationQueryDto` is `PaginationQuery([])`: sorted by `createdAt` only.
- **Service**: `pageWindow<Sort>(query)` turns it into a `PageWindow` (`{ limit, after, offset, sort: { field, direction }, q }`; an empty `q` is undefined) and throws 400 `pagination_conflict` when both `page` and `after` come; it passes the window to the repository with the filters apart, and maps the repository's `InvalidCursorError` with `.catch(mapInvalidCursor)` (400 `invalid_cursor`).
- **Repository**: one `page(window, ...)` method maps each sort field to a column or expression (`lower(name)` for text), filters `q` with `contains(column, q)` (`utils/search.ts`: `ilike` with `%` and `_` escaped), and returns `keysetPage(window, { keys, id, filter, rows, count, item, cursorOf })` (`utils/keyset-page.ts`). It runs in parallel the page (`rows` gets the `where` with the cursor, the `orderBy`, `limit + 1` and the `offset`; `utils/keyset.ts`), the `count` with the same filters but no cursor, and `item(key, after)`, a select of the cursor item's key and id by id (and by `companyId` in a company-scoped list), without the filters, so an item filtered out since the previous page still marks the position. No row from it throws `InvalidCursorError`; the result is `toPage(rows, window, total, cursorOf)`.
- **Index**: an index on the default order, `(created_at, id)`, with `company_id` first in a company-scoped table (`companies_created_at_id_idx`, `invitations_company_id_created_at_id_idx`), and one per other sort field on exactly its key and the id: a case-insensitive sort field needs its matching `lower()` expression index (``index(...).on(sql`lower(${t.name})`, t.id)``: `companies_lower_name_id_idx`, `users_lower_name_id_idx`), or `ORDER BY` sorts the whole table. `test/unit/modules/list-sort-indexes.spec.ts` checks each with `EXPLAIN`; add a new sort field to it.
- **Response**: `class NotePageResponseDto extends PageResponseDto(NoteResponseDto) {}`, the `{ items, nextCursor, total }` body.
- **OpenAPI**: `@ApiErrorResponse(400, INVALID_PAGINATION)` (`#/platform/openapi/error-descriptions`), joined to the route's other 400 reasons; the route `description` says the default order and what `q` searches.

`src/modules/company/` (`GET /companies`) is the reference; `src/modules/member/` (`GET /users`, sorted by a joined table's columns) and `src/modules/invitation/` (company-scoped) apply it too.

## Files

`src/platform/storage/` stores any image or document for any module, on `@nestjs/storage`. It holds no business rule: a module decides what to accept and where the key is kept.

- **Disks**: `public` (`PUBLIC_DISK`: avatars, logos; permanent URLs, served by a CDN in production) and `private` (`PRIVATE_DISK`, the default: documents; only signed URLs that expire). `createStorageOptions()` (`storage.config.ts`) builds them as local folders (`STORAGE_DRIVER=local`, development and tests) or as two R2 buckets (`s3`); the rest of the code is the same in both. Inject one with `@InjectDisk(PUBLIC_DISK) private readonly files: StorageDisk`.
- **Upload**: `@UploadFile({ field, disk, folder, contentTypes, maxSize })` on the route streams the multipart field onto the disk at `<folder>/<uuid>.<ext>` before the handler runs, and documents the multipart body and its errors; `@UploadedFile() file: StoredUpload` then holds `file.key`. The type is detected from the bytes (415 `unsupported_file_type`), a file over `maxSize` is refused without leaving anything (413 `file_too_large`), and a request without the file is 400 `file_required`. Uploads to `public` are cached as immutable: every upload has a new key.
- **Types and sizes**: `file-types.ts` has presets (`IMAGE_TYPES`, `DOCUMENT_TYPES`, `MAX_IMAGE_SIZE`, `MAX_DOCUMENT_SIZE`, `MiB`); a module derives its own from them when they differ (`auth/utils/avatar.ts` and `company/utils/logo.ts`: `IMAGE_TYPES` without AVIF, up to 2 MiB).
- **After the upload**: the file is stored before the handler runs, so wrap what the handler does with it in `discardOnError(disk, key, () => ...)`: when it fails (validation, a 404, a transaction) the file is deleted and the error goes on. Delete a replaced file only after the new key is saved.
- **Keys, not URLs**: store the key in the table. Answer `disk.url(key)` for a public file, or `await disk.signedUrl(key, { expiresIn: '5m', filename })` for a private one, from the route that checked who may see it.
- **Serving**: with the local driver, `FilesController` serves `GET /public/<key>` and the signed `GET /files?...`; with R2 both answer 404, the CDN and the bucket serve the files.
- **Tests**: `createTestApp()` replaces both disks with `InMemoryDisk`s, returned as `storage`: `storage.public.keys()` lists what a test stored.

`PUT /auth/me/avatar` (`src/modules/auth/`) is the reference; `PUT /companies/:id/logo` (`src/modules/company/`) does the same on a company route, checking the path's company inside `discardOnError()` because the upload runs before the handler (and before its pipes).

## Tables and migrations

1. Add the tables to the module's `<feature>.schema.ts`. Schema files import each other and `platform/database/utils/columns` with relative `.js` paths, not `#/`: drizzle-kit and `bun scripts/` load them outside the app, where `#/` resolves to `dist/`.
2. Export them from `src/schema.ts` (one `export *` line per module) and add relations in `src/database.ts`.
3. `bun run db:generate --name=<what_changed>`; review and commit the generated SQL.

Rules:

- Generated migrations are never edited by hand once committed: change the schema and generate another one.
- Data every environment needs (system roles, lookup values) is seeded in a custom migration: `bun run db:generate --custom --name=seed_<what>` creates an empty `migration.sql` you write by hand, idempotent (`INSERT ... ON CONFLICT DO NOTHING`). Example: `drizzle/20261208222109_move_admin_role_to_platform_admin` (custom, data only). Test data and demo users never go in migrations.
- Migrations run as a release step, `bun run db:migrate` once per deploy before the new version starts, never at app boot: several instances would race to apply them. The e2e tests apply them to PGlite in `createTestApp()`.
- They run while the previous version still serves (see [Deploy](guide.md#deploy-docker-on-a-vps)): keep them compatible with it. Add columns and tables first, drop what the old code uses in a later deploy.
- Anything else that must run once per deploy goes in `scripts/release.sh`, idempotent and exiting non-zero on failure.

## Errors

Every error answers the same body, built by the global `AllExceptionsFilter` (`src/platform/errors/all-exceptions.filter.ts`, an `APP_FILTER`, so tests get it too):

```json
{
  "statusCode": 409,
  "error": "Conflict",
  "message": "Email or username already registered",
  "code": "optional_machine_code"
}
```

- `message` is a string, or the list of messages for a validation 400.
- `code` is optional and stable, for clients to branch on. Add one with `throw new ForbiddenException({ message: '...', code: 'my_code' })`, and list it in [guide.md](guide.md#error-codes).
- Throw Nest's `HttpException`s (`NotFoundException`, `ConflictException`, ...) from services and controllers. Anything else is logged and answered `500 { statusCode: 500, error: 'Internal Server Error', message: 'Internal server error' }`, never with its details.
- Repositories never throw HTTP exceptions: they throw a domain error (`DuplicateUserError` in `src/modules/user/user.errors.ts`) and the service maps it to the HTTP one.
- The only exception: a failed `/ready` keeps Terminus's own 503 body (`HealthCheckFilter`), which says which check is down.

## OpenAPI

`@nestjs/swagger`, set up by `setupOpenApi()` (`src/platform/openapi/openapi.ts`) from `configureApp()`: Swagger UI at `/docs`, the document at `/docs-json`, with bearer auth. On everywhere except `NODE_ENV=production`, where `SWAGGER_ENABLED=true` turns it on. Both are served outside Nest's router, so they need no `@Public()` and no token.

The Swagger CLI plugin (`nest-cli.json`) reads DTO types and class-validator rules at `nest build` in `*.dto.ts` files, so DTOs need no `@ApiProperty()` (add one only for what types can't say: a format, an enum, a union, a description). Vitest doesn't run the plugin: in tests the document lists the routes but not the DTO schemas. A `PickType()`/`OmitType()` DTO imports them from `@nestjs/swagger`, not `@nestjs/mapped-types`, or the document loses its fields.

Every endpoint is documented; a new one gets:

- its controller's tag (`@ApiTags('<feature>')`) and `@ApiOperation({ summary })`, plus a `description` only for what isn't obvious (rate limits, env flags, what a 202 means, which tokens stop working);
- its success response with the status it really answers and a response class for the body (`@ApiOkResponse({ type: NoteResponseDto })`, a `*-response.dto.ts` in the module's `dto/`, mirroring what the service returns; annotate the handler's return type with it so the compiler checks it), or `@ApiNoContentResponse()` / `@ApiAcceptedResponse()`;
- its error responses as the route really answers them, with `@ApiErrorResponse(status, description)` (`#/platform/openapi/api-error-response`, the `ErrorResponse` body): 400 when it validates a body, 401 when it needs a token, 403/404/409 from its rules, 429 (every route not under `@SkipThrottle()`). Reuse the shared descriptions: the generic ones (`NO_TOKEN`, `GLOBAL_LIMIT`, `VALIDATION_FAILED`, `INVALID_PAGINATION`, `EMAIL_NOT_QUEUED`, `tooManyRequests()`) from `#/platform/openapi/error-descriptions`, the company ones (`NO_COMPANY`, `BAD_ID`, `forbidden()`) from `#/modules/authorization/utils/error-descriptions`; keep only a module's own texts local;
- `@ApiBearerAuth()` when it requires a token (not on `@Public()` routes).

The document's title, description and version are `API_INFO` in `src/configure-app.ts`, passed to `setupOpenApi()` and to `scripts/openapi-export.ts`; `platform/openapi/` holds no app text. `createOpenApiDocument()` builds the document for both `/docs-json` and `docs/openapi.json`. That file is committed and generated, never edited by hand: `bun run openapi:export` (it runs `nest build`, then `node scripts/openapi-export.ts`: bun doesn't resolve the `#/*` imports of `dist/`) regenerates it without a database, Redis or `.env`; commit it with the change. `bun run openapi:check` exits 1 when it is stale, and `test/openapi.e2e-spec.ts` fails when it no longer lists the app's routes, tags, summaries, status codes and bearer auth.

## Code style

Code is written to be read by people first: blank lines separate the steps of a function, and comments are rare. `src/modules/auth/auth.service.ts` and `src/modules/auth/jwt-auth.provider.ts` are the reference.

Comments in production code (`src/`, `scripts/`):

- None inside function bodies: name the variable or extract a function instead.
- None on constants, types, fields, decorators or short methods whose name already says it (no `/** ... */` on type fields).
- Only above a method, class or table whose business rule or library quirk the code cannot show (who may call it, what it must never reveal, why a row lock or a separate table), kept to a few lines. The rest of the explanation belongs in the docs or the OpenAPI `description`.

Tests (`test/`) may comment more, to explain their setup and the scenario each case covers.

Blank lines inside a function:

- Before and after every multi-line `if`/`for`/`try` block, and after a guard (`if (...) return/throw`) that ends a step.
- A one-line guard stays right under the line whose value it checks (`const found = await ...; if (!found) return null;`).
- After a multi-line statement (a chained query, a multi-line call) when another statement follows.
- Between steps that do different things (read, check, write, notify), e.g. a transaction and the email sent after it.
- Before the final `return` of a function with more than two statements.
- Between top-level multi-line declarations (error bodies, option objects).

No trailing whitespace, and no blank line right after `{` or before `}`. `bun run format` runs Prettier on `src/` and `test/`.
