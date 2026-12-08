# Feature: openapi-docs

Document every available endpoint in the OpenAPI (Swagger) document, and keep that document as JSON in the repository (`docs/openapi.json`).
Work on `main`, one commit, no push. The parent commits; workers never run git add/commit.

## Specs

- S1 Request: "Ya esta configurado swagger, ahora quiero que docuementes los endpoins ahora disponibles y tambien que agregues que se guarde en tipo json en una seccion del repositorio". Swagger is set up in `src/platform/openapi/openapi.ts` (UI `/docs`, JSON `/docs-json`); the `@nestjs/swagger` CLI plugin (`nest-cli.json`) infers DTO schemas at `nest build` only.
- S2 Document every endpoint: `/auth/*` (12 routes in `src/modules/auth/auth.controller.ts`), `/health`, `/ready` (`src/platform/health/health.controller.ts`), and the existing `/docs-json` entry. Each operation has:
  - a tag (`auth`, `health`);
  - a one-line summary (`@ApiOperation`), plus a description only where behaviour is not obvious (throttle limits, `REQUIRE_EMAIL_VERIFICATION`, 202 meaning "accepted, email queued", tokenVersion invalidation);
  - its success response with status code and body schema. Bodies need response classes the plugin can read (for example tokens returned by sign-in/refresh/change-password, the `AuthUser` returned by `/auth/me`, sign-up result, health result); read the service return types to define them, never guess;
  - its documented error responses (400 validation, 401, 403, 409, 429 as each route really returns them), with an `ErrorResponse` schema matching the `AllExceptionsFilter` body in AGENTS.md "Errors" (`statusCode`, `error`, `message` string or string[], optional `code`), and the `/ready` 503 Terminus body;
  - bearer auth only on routes that require a token (not on `@Public()` ones).
  - The document title/description says what the API is (instead of the bare `API`).
  - No behaviour change: decorators and response classes only; no change to status codes, bodies, guards or validation.
- S3 JSON in the repository: `docs/openapi.json` (pretty-printed, 2 spaces, trailing newline, stable key order so diffs are reviewable), generated — never hand-edited — by `bun run openapi:export`.
  - The export uses the built app (`dist/`, via `#/*` under bun) so the plugin's DTO schemas are included; the script builds first or documents that it needs `bun run build`.
  - It must not need PostgreSQL, Redis, SMTP or a real `.env`: generate without opening connections (e.g. `NestFactory.create(AppModule, { preview: true })` or equivalent, verified) and supply placeholder values only for required env vars that are missing, without reading any `.env*` file.
  - The same document builder is used by `/docs-json` and by the export (one function in `src/platform/openapi/`), so they cannot diverge. The export works whatever `NODE_ENV`/`SWAGGER_ENABLED` say.
  - `bun run openapi:export -- --check` (or `openapi:check`) exits 1 with a clear message when `docs/openapi.json` is stale, 0 when up to date, and writes nothing.
- S4 Guard against a stale file: an automated test fails when `docs/openapi.json` no longer lists the same paths and methods as the live `/docs-json` (Vitest does not run the plugin, so compare paths/methods/tags/status codes, not DTO schemas).
- S5 Docs: README section about the API docs (`/docs`, `/docs-json`, `docs/openapi.json`, when and how to regenerate, the check); AGENTS.md "OpenAPI" updated: every new endpoint gets tag, summary, responses, and `bun run openapi:export` regenerates the committed file.

## Tasks

- T1 S1-S5 — decorators + response classes, shared builder, export script, committed JSON, staleness test, docs — route: worker (context backstop) — commit: b3c63eb

## Log

- L1 "Ya esta configurado swagger, ahora quiero que docuementes los endpoins ahora disponibles y tambien que agregues que se guarde en tipo json en una seccion del repositorio"
- L2 Parent decisions (technical, agent-owned): file at `docs/openapi.json`; generated from the built app; descriptions in English (repository artifacts default to English).
- L3 Deviation accepted: the export runs on Node (`nest build && node scripts/openapi-export.ts`), because bun 1.3.14 cannot resolve the `#/*` imports of dist/; Node is what runs dist in production. /auth has 11 routes (spec said 12); all documented. /docs-json tagged `docs`.
- L4 Checks: tsc 0; lint 0 errors; unit 147 passed; e2e 87 passed with --maxWorkers=4; openapi:check exit 0; stale copy → exit 1, nothing written; export completes with DB/Redis unreachable. Full e2e with default workers times out in setup hooks both at base (13/14 files, changes stashed) and with the change: pre-existing, environment parallelism.
