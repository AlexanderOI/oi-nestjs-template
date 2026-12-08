# Feature: platform-modules-layout

Split `src/` into `platform/` (infrastructure) and `modules/` (business), so the template grows the same way as modules are added.
Work on `main`, one commit per task, no push.

## Specs

- S1 Names: "ME gusta platform/ + modules/". Infrastructure (config, database, errors, health, logger, mail, openapi, queue, rate-limit) goes in `src/platform/`; business (auth, authorization, role, user) goes in `src/modules/`. Bootstrap (`main.ts`, `app.module.ts`, `configure-app.ts`) stays at the root of `src/`. `test/unit/` mirrors the new layout.
- S2 Pure move: the first commit only moves files and rewrites imports, with no logic change; `bun run test` and `bun run test:e2e` stay green.
- S3 Schema per module: each module owns its tables in `<feature>.schema.ts`; an aggregate schema outside `platform/` re-exports them for Drizzle; `drizzle.config.ts` reads it; `bun run db:generate` produces no new migration.
- S4 Boundary enforced by lint: `src/platform/**` must not import `src/modules/**`; a module uses another only through what that module exports.
- S5 Docs: `AGENTS.md` (folder structure, "Adding a feature", queue recipe and every path) and README describe the new layout.
- S6 Permission catalog stays in one known place (`PERMISSIONS`) for now; splitting it per module is out of scope.

## Tasks

- T1 S1 S2 — move to platform/ and modules/, rewrite imports — route: inline — commit: 36ee014
- T2 S3 — schema per module, aggregate schema, DatabaseModule without business imports — route: inline — commit: 37c76bc
- T3 S4 — lint rule platform -> modules — route: inline — commit: 5f8beca
- T4 S5 — docs — route: inline — commit: 1234920

## Log

- L1 (evaluation request) "Quiero que evalues si es mejor hacer una separacion de modulos de la siguiente forma, cosas de herramientas de codigo, por ejemplo database, config, health. openapi se muevan a una carpeta mods mientras que los de negocio, user, role, auth vayan a una carpeta de app, los nombre de la carpeta aun no lo evalue bien, puedes sugerirme otros mejores nombes, quiero que me digas que opinas y como abordar esto ya que puede crecer muchos modulos con nuevas configuraciones y nuevos modulos de negocio"
- L2 "ME gusta platform/ + modules/, njo hay problema en trabajar y hacer modificaciones en main ya que aun no se usa esta plantilla, me gusta todos los puntos que has mencionado, implementalo"
- L3 Decision: `authorization/` goes to `modules/`, not `platform/` as first proposed: `AuthUser` is built from the `User` table and the permission catalog is business data, so placing it in platform would break S4.
- L4 Evidence: schema files use relative `.js` imports because `bun scripts/user-role.ts` resolves `#/*` to `dist/` (test/unit/scripts/user-role.spec.ts failed with `#/` in schema.ts). `bun run db:generate` reported "No schema changes". Lint rule probed with a throwaway file: `#/schema`, `#/modules/...` and `../../modules/...` rejected, `#/platform/...` allowed.
