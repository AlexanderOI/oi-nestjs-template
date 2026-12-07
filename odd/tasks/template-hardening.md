# Template hardening

Architecture review follow-up for the reusable NestJS template: production bootstrap, health checks,
module boundaries, a single error format, OpenAPI, fewer queries per request, seeds and missing tests.
Work happens directly on `main`, one commit per task, one-line Conventional Commit subjects, no agent authorship.

## Specs

- S1 (F1) Shared `configureApp(app)` used by `main.ts` and `test/support/test-app.ts`: `enableShutdownHooks()`, JSON `ConsoleLogger` redacting `password`, `authorization`, `refreshToken`, `token`; CORS restricted to `CORS_ORIGINS`; `helmet`; trust proxy; keep-alive timeouts longer than a load balancer's.
- S2 (F2) Remove the Hello World sample (`AppController`, `AppService`, their unit spec and `test/app.e2e-spec.ts`); add `src/health/` with `@nestjs/terminus`: `GET /health` (liveness, no database) and `GET /ready` (database ping), both `@Public()` and `@SkipThrottle()`, `gracefulShutdownTimeoutMs`.
- S3 (F3) Role and permission queries move out of `UserRepository` into `src/authorization/role.repository.ts`; `UserRepository` handles users only; `AGENTS.md` documents where roles/permissions live.
- S4 (F4) One error body for every error: `{ statusCode, error, message, code? }` via a global `APP_FILTER`; unexpected errors answer a generic 500 and are logged; repositories don't throw HTTP exceptions; documented in `AGENTS.md`.
- S5 (F9/F11/F12/F14) Typed config reads everywhere (`ConfigService<EnvironmentVariables, true>` + `infer: true`); `resendVerification` takes `AuthUser`; Spanish comments translated to English.
- S6 (F6) OpenAPI with `@nestjs/swagger` at `/docs` (disabled in production unless enabled by env).
- S7 (F7) Signed-in user, roles and permissions loaded with fewer sequential queries per authenticated request.
- S8 (F8) Seed data convention (`db:generate --custom`) and "migrations run as a release step" documented in `AGENTS.md`.
- S9 (F10) Missing tests: failing mail send on sign-up/resend, token of a deleted user answers 401, `user:role` script behaviour covered where testable.

## Tasks

- T1 S1 inline — configure-app (shutdown, logs, CORS, helmet) — commit: 7d6a4cb
- T2 S2 inline — health module, remove sample — commit: 813f17b
- T3 S3 inline — RoleRepository split (src/role/) — commit: see git log
- T4 S4 inline — global error filter — commit: done
- T5 S5 inline — typed config, AuthUser, English comments — commit: done
- T6 S6 inline — Swagger — commit: done
- T7 S7 inline — fewer auth queries — commit: done
- T8 S8 inline — seeds/migrations docs — commit: done
- T9 S9 inline — missing tests — commit: done
- T10 review follow-up (R3-001..R4-004) — commit: done

## Log

- L1 User: "Bien, ahora quiero que actues como una arquitecto de software para revision de codigo actual y si hay mejora de estructura de carpeta o codigo, si tienen alguna habilidad para esto usala y luego propon ajustes-cambios-mejoras"
- L2 User selected blocks: "Base: health + configure-app (2, 1)", "Ordenar módulos y errores (3, 4, 9, 11)", "Extras: Swagger, query única, seeds, tests (6, 7, 8, 10)"; not queues (5, 12). Branch: "Directo en main".
- L3 User commit rules: "si es un cambio pequeño como lo de ahora sea de una sola linea, si es grande puede tener mas, siempre en ingles, nunca agregues a un agente como autor o coautor".
- L4 User: "Has las correcciones" (fix the 9 advisory findings of native review review-66586a5d68cc7ec7).
