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

Nest's packages are ESM only, and this project is ESM too: imports inside `src/` use the `#/` alias without an extension (`import { AppService } from '#/app.service'`, declared in `package.json` `imports`; Vitest maps it to `src/`), relative imports, if any, end in `.js`, `__dirname` doesn't exist (use `import.meta.dirname`), and tests run on Vitest, so mocks are `vi.fn()`, not `jest.fn()`.

In this project, `src/main.ts` creates the app and listens on `PORT` (3000 by default) and `src/app.module.ts` is the root module that imports the others. Unit tests are `*.spec.ts` files in `test/unit/`, mirroring `src/`, and e2e tests are `*.e2e-spec.ts` files in `test/`; Vitest runs them (`bun run test`, `bun run test:e2e`). The package manager is bun: use `bun install` / `bun add`, not npm.

When a task says how to test, follow it. When it says nothing, cover the behaviour you change with focused tests rather than adding broad e2e suites.

## Architecture

This repository is a template that new projects start from. Follow the patterns below so every project grows the same way; when a task needs something not covered here, copy the closest existing module.

### Folder structure

```
src/
  main.ts                  creates the app with createLogger(), listens on PORT
  logger.ts                createLogger(nodeEnv): JSON without debug/verbose in production, text with every level elsewhere
  configure-app.ts         helmet, CORS, trust proxy, OpenAPI docs, shutdown hooks; main.ts and tests both call it
  app.module.ts            root module: imports every feature module
  config/env.validation.ts every env var, validated at startup (add new ones here)
  database/                Drizzle: schema.ts (all tables), relations.ts, database.ts (Database type), database.module.ts
  auth/                    sign-up/in, JWT + refresh tokens, email verification, password reset
    dto/ handlers/ mails/ stores/
  authorization/           permission catalog, PermissionPolicy, @RequirePermission()
  errors/                  AllExceptionsFilter: the single error body (global APP_FILTER)
  openapi/                 Swagger UI at /docs, JSON at /docs-json (off in production unless SWAGGER_ENABLED=true)
  mail/mail.module.ts      mail transport: SMTP when SMTP_URL is set, otherwise logs
  health/                  GET /health (liveness) and GET /ready (database ping), @nestjs/terminus
  rate-limit/              global ThrottlerGuard (per user, or per IP for guests)
  role/                    RoleRepository: a user's roles and permissions (future roles CRUD goes here)
  user/                    UserRepository: users only
drizzle/                   migrations: generated ones (never edited by hand) and custom ones (seeds, written by hand)
scripts/                   one-off CLI scripts (bun scripts/<name>.ts)
test/
  *.e2e-spec.ts            e2e tests through HTTP (Supertest)
  support/test-app.ts      createTestApp(): real AppModule on in-memory PGlite, emails in `mailbox`
  unit/                    *.spec.ts, mirroring src/
```

### Adding a feature

One folder per feature, `src/<feature>/`:

- `<feature>.module.ts`, imported in `app.module.ts`.
- `<feature>.controller.ts`: HTTP only, validates input with DTOs and calls the service.
- `<feature>.service.ts`: business rules.
- `<feature>.repository.ts`: the only place with Drizzle queries; inject the database with `@InjectDrizzle() private readonly db: Database`.
- `dto/`: class-validator DTOs (the global `ValidationPipe` uses `whitelist` and `transform`).
- `mails/`: the feature's emails, if any.

New tables go in `src/database/schema.ts` (relations in `relations.ts`), then `bun run db:generate --name=<what_changed>`; review and commit the generated SQL. Cover the feature with an e2e test using `createTestApp()`.

### Migrations and seed data

- Generated migrations (`bun run db:generate --name=<what_changed>`) are never edited by hand once committed: change the schema and generate another one.
- Data every environment needs (system roles, lookup values) is seeded in a custom migration: `bun run db:generate --custom --name=seed_<what>` creates an empty `migration.sql` you write by hand (idempotent `INSERT ... ON CONFLICT DO NOTHING`). The `admin` role is seeded this way, by the `INSERT` at the end of `drizzle/20261206000918_add_roles/migration.sql`. Test data and demo users never go in migrations.
- Migrations run as a release step, `bun run db:migrate` once per deploy before the new version starts, never at app boot: several instances would race to apply them. The e2e tests apply them to PGlite in `createTestApp()`.

### Errors

Every error answers the same body, built by the global `AllExceptionsFilter` (`src/errors/all-exceptions.filter.ts`, an `APP_FILTER`, so tests get it too):

```json
{ "statusCode": 409, "error": "Conflict", "message": "Email or username already registered", "code": "optional_machine_code" }
```

- `message` is a string, or the list of messages for a validation 400.
- `code` is optional and stable, for clients to branch on: `missing_credentials` (401 without a token, from `@nestjs/authentication`'s `errorCode`), `email_not_verified` (403 at sign-in). Add one with `throw new ForbiddenException({ message: '...', code: 'my_code' })`.
- Throw Nest's `HttpException`s (`NotFoundException`, `ConflictException`, ...) from services and controllers. Anything else is logged and answered `500 { statusCode: 500, error: 'Internal Server Error', message: 'Internal server error' }`, never with its details.
- Repositories never throw HTTP exceptions: they throw a domain error (`DuplicateUserError` in `src/user/user.errors.ts`) and the service maps it to the HTTP one.
- The only exception: a failed `/ready` keeps Terminus's own 503 body (`HealthCheckFilter`), which says which check is down.

### OpenAPI

`@nestjs/swagger`, set up by `setupOpenApi()` (`src/openapi/openapi.ts`) from `configureApp()`: Swagger UI at `/docs`, the document at `/docs-json`, with bearer auth. On everywhere except `NODE_ENV=production`, where `SWAGGER_ENABLED=true` turns it on. Both are served outside Nest's router, so they need no `@Public()` and no token.

The Swagger CLI plugin (`nest-cli.json`) reads DTO types and class-validator rules at `nest build`, so DTOs need no `@ApiProperty()`. Vitest doesn't run the plugin: in tests the document lists the routes but not the DTO schemas. Add `@ApiBearerAuth()`, `@ApiOkResponse()` and the like only where the inferred document isn't enough.

### Authentication

`@nestjs/authentication` with a global guard: **every route requires a bearer access token** unless it is marked `@Public()`.

- Endpoints live in `src/auth/auth.controller.ts` under `/auth`: `sign-up`, `sign-in`, `refresh`, `sign-out`, `sign-out-all`, `me`, `verify-email`, `verify-email/resend`, `forgot-password`, `reset-password`, `change-password`.
- Access token: JWT signed with `JWT_SECRET`, 15 minutes. Refresh token: 30 days, stored in the database (`DrizzleRefreshTokenStore`).
- Get the signed-in user with `@CurrentUser() user: AuthUser` (`#/authorization/auth-user`); it carries `roles` and `permissions`.
- Changing the password or signing out everywhere bumps `users.tokenVersion`, which invalidates older access tokens.
- `REQUIRE_EMAIL_VERIFICATION=true` refuses sign-in until the email is verified.

Do not write a custom guard, JWT logic or password hashing: extend what is in `src/auth/`.

### Authorization

`@nestjs/authorization`, **deny by default**: a non-public route that declares no permission answers 403.

1. Add the module's actions to the catalog in `src/authorization/permissions.ts`:
   ```ts
   export const PERMISSIONS = {
     users: ['view', 'create', 'edit', 'delete'],
     roles: ['view', 'create', 'edit', 'delete'],
     invoices: ['view', 'create'], // new
   } as const;
   ```
2. Guard each route; every listed permission is required:
   ```ts
   @RequirePermission('invoices.view')
   @Get()
   findAll() {}
   ```
3. Routes any signed-in user may call (their own account, profile) use `@Can.Anyone()` from `@nestjs/authorization`.

Roles are rows in `roles`; queries about them live in `RoleRepository` (`src/role/`), never in `UserRepository`. `JwtAuth.validate()` builds the `AuthUser` from both on every request, with two sequential queries: the user first, and only for a valid token (the user exists, its `ver` matches) their roles (`RoleRepository.accessOf()` is a single join). Keep this path at that cost. They are stored with their permissions in `role_permissions`; a user gets roles through `user_roles`. A system role (`admin`) has every permission. Give a user a role with `bun run user:role <email> <role>`.

### Sending email

`@nestjs/mail`. Without `SMTP_URL` emails are only logged; in tests they land in `mailbox`.

1. Write the email as a provider in `src/<feature>/mails/<name>.mail.ts`:
   ```ts
   @Injectable()
   export class WelcomeMail implements Mailable<{ name: string }> {
     render({ name }: { name: string }) {
       return { subject: 'Welcome', html: html`<p>Hi ${name}</p>` };
     }
   }
   ```
2. Register it in the feature module's `providers`.
3. Inject `Mailer` and send it:
   ```ts
   await this.mailer.send(WelcomeMail, { to: user.email, data: { name: user.name } });
   ```

Always use the `html` tag: it escapes the interpolated values. See `src/auth/mails/` for working examples.

### Queues

Not installed yet. When a task needs background jobs, use `@nestjs/bullmq` (Redis in `docker-compose.yml`, `REDIS_URL` in `env.validation.ts`) with the processor in `src/<feature>/<feature>.processor.ts`, and document the pattern here.

### Configuration

Every env var is declared and validated in `src/config/env.validation.ts`; the app refuses to start with an invalid one. Read them with `ConfigService<EnvironmentVariables, true>` and `config.get('NAME', { infer: true })`, never with `process.env` inside `src/` (the one exception is the logger in `main.ts`, created before `ConfigService` exists).

Logs: `createLogger(nodeEnv)` (`src/logger.ts`) builds the app's `ConsoleLogger`. In production it writes JSON lines with `log`, `warn`, `error`, `fatal`; elsewhere readable text that also keeps `debug` and `verbose`. Both mask `password`, `authorization`, `refreshToken` and `token` in logged objects (never in string messages: don't interpolate secrets). Use `new Logger(MyClass.name)` in classes.

Health and shutdown: `/ready` pings the database with a 3 s timeout (`DATABASE_PING_TIMEOUT_MS` in `src/health/database.health.ts`); a failure is logged and its reason goes in the 503 body. On SIGTERM, Terminus switches `/health` and `/ready` to 503 `{ "status": "shutting_down" }` and waits `SHUTDOWN_DELAY_MS` (default 0) before Nest closes the HTTP server and the database, so the load balancer stops routing traffic first. In production set `SHUTDOWN_DELAY_MS` above the load balancer's health-check interval (e.g. `15000`) and below the orchestrator's kill grace period.

App-wide HTTP setup (middleware, CORS, global settings) goes in `src/configure-app.ts`, never only in `main.ts`: the e2e tests don't run `main.ts`. Browser origins allowed by CORS are listed in `CORS_ORIGINS` (comma separated), each a bare origin as the browser sends it: `https://app.example.com` or `http://localhost:5173`, no path, no trailing slash (the app refuses to start otherwise).
