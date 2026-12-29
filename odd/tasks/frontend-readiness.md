# Frontend readiness

Backend work before the frontend template (Next.js with SSR for first loads, then TanStack Query). The backend must stay a base for any kind of frontend.
Only T1 is authorized for implementation now; T2 needs plan approval; the rest are pending.

## Specs

- S1 (profile): "Quiero que hagas un plan de flujo del punto 1 de como se implementaria para que lo apruebe, es necesario que pueda ser editado" (point 1 = `PATCH /auth/me` to edit own `name`, `username`, `avatar`).
- S2 (avatar): "El punto 2 tambien quiero implementarlo, pero tambien sirve nest/storage para claudinary?"
- S3 (refresh token): "El punto 3 vivira en una cookie"
- S4 (list sort and search): "4 Que se ordene siempre por fecha por defecto, agrega el campo de sort al Dto, el muchos campos habra el campo de busqueda, en casi todos los list, tambien quiero agregar eso al DTO y que se excluya en caso que no se necesite, agregalo tambien en los filtros actuales en nombre"
- S5 (leave company): "5 - Es verdad, debes agregarlo, pero si un usuario lo creo un administrador dentro no se le debe permitir salir, ya que es un usuario solo de esa empresa"
- S6 (company Admin edits company): "6 - Tambien hay que agregar para que el admin de una empresa pueda editarlo"
- S7 (sessions per device): "7 - por ahora no se tendra en cuenta"
- S8 (delete own account): "8 - Tambien agrega esto, pero dime. como se tendra en cuenta esto para auditoria, por ejemplo si queda registrado que el usuario creo un item, no quiero que eso se elimine del nombre, tampoco debe permitir si es un usuario creado solo para esa empresa"
- S9 (audit screen): "9 - La pantalla de auditoria queda como pendiente, es mucho mas grande"
- S12 (storage module): "Sigamos con T3, alamcenamiento con R2, dame el plan de implementacion, debe ser un modulo de plataforma que no tenga kigca y se pueda usar para subir cualquier documento/imagen en cualquier modulo"
- S10 (test hygiene): "Has el higiene de test, lo demas queda pendiente" (point: e2e must not depend on the local `.env` — `REQUIRE_EMAIL_VERIFICATION=true` there makes sign-in answer 403 — and must not time out in hooks when run in parallel).
- S11 (frontends): "El back debe poder servir como base para cualquier tipo de front, pero inicialmente sera Nextjs con SSR para carga iniciales de las paginas y luego con tanstack query"

## Tasks

- T1 [S10] Test hygiene: e2e independent of `.env`, no hook timeouts in parallel. Route: worker. Status: done (verified by the parent: plain `bun run test:e2e` 279/279 with the local env file present; lint clean). Commit: 6e5ecc0
- T2 [S1, S11] `PATCH /auth/me` profile edit. Route: plan for approval first (gentle_ui checklist `plan-patch-auth-me`). Status: implemented and verified (lint, unit 216/216, e2e 292/292, openapi:check), done (independent verify pass, L8); unknown fields per L7 (global 400). Native review declined by the user for this commit. Commit: 603fcd7 (preceded by refactor 574ade3: username helpers in user/utils, @Username in user/decorators)
- T3 [S2, S12] Storage platform module on R2 (@nestjs/storage) + avatar as its first consumer. Route: plan for approval first (gentle_ui checklist `plan-storage-r2`). Status: done (L12); a real R2 round trip is not verified (needs credentials). Commit: 3dee78a (native review review-f155051296a37bef approved, 6 non-blocking advisories in L14)
- T4 [S3, S11] Refresh token in an httpOnly cookie, usable from Next.js SSR and from other clients. Status: done (L17). Commit: 5298bcb (merged into main)
- T5 [S4] Pagination standard: default order by creation date, `sort` and optional `q` search in the DTO, `q` by name on current lists. Status: done (L17). Commit: bffbc79 (merged into main)
- T6 [S5] Leave a company; forbidden for users created inside that company. Status: done (L28, L29). Commit: 53283f4
- T7 [S6] Company Admin edits own company. Status: done (L22): already implemented before this backlog. Commit: e337d61/0796dee
- T7b [S6, L23, L24] Company slug history and company logo. Status: done (L25). Commit: c8e8742 (review declined by the user)
- T8 [S8] Delete own account keeping audit names; forbidden for users created inside a company. Status: done (L32, L33). Commit: c68bb80
- T9 [S9] Audit screen. Status: pending (bigger, later). Commit: -
- T10 [S7] Sessions per device. Status: dropped for now. Commit: -

## Log

- L1 (user, verbatim): "Quiero que hagas un plan de flujo del punto 1 de como se implementaria para que lo apruebe, es necesario que pueda ser editado

El punto 2 tambien quiero implementarlo, pero tambien sirve nest/storage para claudinary?

El punto 3 vivira en una cookie

4 Que se ordene siempre por fecha por defecto, agrega el campo de sort al Dto, el muchos campos habra el campo de busqueda, en casi todos los list, tambien quiero agregar eso al DTO y que se excluya en caso que no se necesite, agregalo tambien en los filtros actuales en nombre

5 - Es verdad, debes agregarlo, pero si un usuario lo creo un administrador dentro no se le debe permitir salir, ya que es un usuario solo de esa empresa

6 - Tambien hay que agregar para que el admin de una empresa pueda editarlo

7 - por ahora no se tendra en cuenta

8 - Tambien agrega esto, pero dime. como se tendra en cuenta esto para auditoria, por ejemplo si queda registrado que el usuario creo un item, no quiero que eso se elimine del nombre, tampoco debe permitir si es un usuario creado solo para esa empresa

9 - La pantalla de auditoria queda como pendiente, es mucho mas grande

Has el higiene de test, lo demas queda pendiente

El back debe poder servir como base para cualquier tipo de front, pero inicialmente sera Nextjs con SSR para carga iniciales de las paginas y luego con tanstack query"

- L2 (evidence): `@nestjs/storage` ships LocalDisk, S3Disk (AWS S3, R2, MinIO, B2, GCS) and InMemoryDisk; Cloudinary is not supported and custom disks are not documented (https://docs.nestjs.com/application/file-storage.md).
- L3 (evidence): e2e fail with 403 `email_not_verified` when the local `.env` sets `REQUIRE_EMAIL_VERIFICATION=true`; with it forced to `false` and `--maxWorkers=2`, 279/279 pass. Default parallel run times out in hooks (10 s).
- L5 (user decision, T2): approved checklist `plan-patch-auth-me` v2; every item checked except "Uso desde Next.js" (frontend usage, informative). Approved plan, verbatim:
  - Contrato: PATCH /auth/me. Token obligatorio, @Can.Anyone(), sin X-Company-Id. Responde 200 con el mismo AuthUserResponseDto de GET /auth/me, así TanStack Query actualiza la caché ['me'] con la respuesta, sin un GET extra.
    - Body: name? (opcional, trim, 1-100)
    - Body: username? (opcional, misma regla que sign-up: 3-30, minúsculas, números o _)
    - Body vacío o sin cambios: 200 con el perfil actual, sin escribir
    - Fuera de este endpoint: email (ya tiene /auth/change-email con confirmación), password (/auth/change-password), avatar (T3, PUT /auth/me/avatar)
  - DTO: UpdateProfileDto con class-validator. Reusa las validaciones de username de sign-up para no duplicar la regla. Campos desconocidos rechazados por el ValidationPipe global (whitelist).
  - Servicio: AuthService.updateProfile(authUser, dto)
    - username tomado: 409 code username_taken (mismo code que sign-up)
    - username se normaliza a minúsculas antes de comparar
    - La empresa personal NO se renombra al cambiar el username (el test ya fija ese comportamiento)
    - No toca tokenVersion: los tokens siguen válidos; el cambio se ve en la próxima request porque JwtAuth lee el usuario de la base
  - Repositorio: UserRepository.updateProfile(id, changes). Un UPDATE; el UNIQUE de username en la base decide la carrera entre dos requests (isUniqueViolation → UsernameTakenError, el servicio lo mapea a 409).
  - OpenAPI: tag auth, summary, 200, 400 VALIDATION_FAILED, 401 NO_TOKEN, 409 username_taken, 429; openapi:export
  - Tests e2e (test/auth.e2e-spec.ts): Cambia name y lo devuelve; GET /auth/me lo refleja. Cambia username (mayúsculas → minúsculas). username de otro: 409 username_taken y nada cambia. username inválido / name vacío / campo desconocido (email): 400 y nada cambia. Body vacío: 200 sin cambios. Sin token: 401. El token sigue sirviendo tras el cambio.
  - Docs: docs/guide.md (tabla de endpoints de auth)
- L6 (evidence, T2): the plan premise "Campos desconocidos rechazados por el ValidationPipe global (whitelist)" was wrong: the global pipe uses `whitelist` without `forbidNonWhitelisted`, so unknown fields are silently dropped on every route. The worker met the approved "campo desconocido (email): 400" with a route-local `StrictBody()` decorator (src/modules/auth/strict-body.decorator.ts) plus `@ApiBody`. Sign-up has no `username_taken` code (plain 409); T2 reuses the `username_taken` body InvitationService already answers. `accept-invitation.dto.ts` still duplicates the username regex. Parent added the `patch /auth/me` entry in test/openapi.e2e-spec.ts and `required: false` on `@ApiBody`.
- L7 (user decision, T2): "Rechazarlos en toda la API (recomendado)": global `ValidationPipe` gets `forbidNonWhitelisted` (src/app.module.ts); `StrictBody()` removed. Contract change for every route: undeclared body/query fields answer 400. Two tests pinned the old behavior and now pin the new one: test/auth.e2e-spec.ts (sign-up with `verified` → 400, no account) and test/roles.e2e-spec.ts S2 (isSystem/companyId → 400, nothing stored). Checks: lint, unit 216/216, e2e 292/292, openapi:check.
- L8 (evidence, T1+T2): independent gentle-ai-verify: S10 pass, S1 pass, S11 pass for T2 scope, L6/L7 pass, no blockers. Advisories applied: docs/guide.md error section states undeclared body/query fields answer 400; VALIDATION_FAILED text updated; test/users.e2e-spec.ts pins `GET /users?_=1` → 400. Advisories left: `GET /users?sort=` is 400 until T5; routes without a query DTO still ignore extra query params; `accept-invitation.dto.ts` still repeats the username regex. Checks: lint, unit 216/216, e2e 293/293, openapi:check.
- L9 (user, verbatim): "Sigamos con T3, alamcenamiento con R2, dame el plan de implementacion, debe ser un modulo de plataforma que no tenga kigca y se pueda usar para subir cualquier documento/imagen en cualquier modulo"
- L10 (evidence, T3): app runs on @nestjs/platform-express (multer available); `users.avatar` is `text NOT NULL DEFAULT ''` and is returned as-is by GET /auth/me. @nestjs/storage: `StorageModule.forRootAsync` (global), disks `LocalDisk`/`S3Disk`/`InMemoryDisk`, R2 = `S3Disk({ endpoint: 'https://<account>.r2.cloudflarestorage.com', region: 'auto', bucket, publicUrl })`, credentials from AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY or `credentials`; `uploadToDisk({ disk, contentTypes, key, cacheControl })` for `FileInterceptor` detects the real type from bytes (415) and enforces `limits.fileSize` (413) without partial files; `url(key)`, `signedUrl(key, { expiresIn, filename })`, `serveFile`, `serveSignedUrl`; tests override `STORAGE_MODULE_OPTIONS` with `InMemoryDisk`. Source: https://docs.nestjs.com/application/file-storage.md
- L11 (user decision, T3): approved checklist `plan-storage-r2` v2: every item checked except "Fuera de este alcance (para después)" (out of scope, as intended) and "Dependencia", which the user then confirmed: "Sí, instalar @nestjs/storage". Approved plan, verbatim:
  - Dependencia: bun add @nestjs/storage (sin AWS SDK: habla S3 por fetch)
  - Variables en env.validation.ts
    - STORAGE_DRIVER: local (default, dev/tests) | s3 (R2 en producción)
    - STORAGE_ROOT (default ./storage, en .gitignore) y STORAGE_SIGNING_KEY (≥32 caracteres, firma las URLs privadas en local)
    - Con s3: S3_ENDPOINT (https://<account>.r2.cloudflarestorage.com), S3_REGION=auto, S3_PUBLIC_BUCKET, S3_PRIVATE_BUCKET, S3_PUBLIC_URL (dominio público o CDN del bucket público), AWS_ACCESS_KEY_ID y AWS_SECRET_ACCESS_KEY (token de R2). La validación las exige solo si STORAGE_DRIVER=s3
  - src/platform/storage/: módulo de plataforma, sin lógica de negocio. No importa nada de modules/ (lo exige el lint). Cualquier módulo lo usa para cualquier imagen o documento.
    - Dos discos: public (avatares, logos: URL pública permanente vía CDN) y private (documentos: solo con URL firmada que expira). Default: private. Separados en dos buckets para que nada se haga público por error
    - storage.config.ts: factory que arma LocalDisk o S3Disk (R2) según STORAGE_DRIVER; el resto del código no cambia entre dev y prod
    - file-types.ts: presets reutilizables IMAGE_TYPES (jpeg, png, webp, avif), DOCUMENT_TYPES (pdf) y tamaños máximos; cada módulo elige o define los suyos
    - Decorador @UploadFile({ field, disk, folder, contentTypes, maxSize }): FileInterceptor + uploadToDisk + ApiConsumes/ApiBody multipart. El tipo se detecta por los bytes (415), el tamaño se corta sin dejar archivos a medias (413), la key es <folder>/<uuid>.<ext>
    - @UploadedFile() requerido: si falta el archivo, 400 code file_required
    - Errores con code estable: 413 file_too_large, 415 unsupported_file_type (mapeados en la plataforma, mismo body de error que el resto)
    - Helper discardOnError(disk, key, fn): si el handler falla después de subir (validación, 404, transacción), borra el archivo para no dejar huérfanos
    - FilesController solo para STORAGE_DRIVER=local: GET /files (serveSignedUrl, privados) y GET /public/:key (serveFile, públicos). Con R2 sirven el bucket y el CDN; esas rutas responden 404
  - Primer consumidor: avatar del usuario
    - PUT /auth/me/avatar (multipart, campo avatar): jpeg/png/webp, máx. 2 MiB, disco public, key avatars/<uuid>.<ext>; responde el perfil como GET /auth/me
    - DELETE /auth/me/avatar: quita el avatar y borra el archivo; responde el perfil
    - users.avatar guarda la key (hoy es '' en todos); la respuesta devuelve la URL pública, o '' sin avatar. Sin migración
    - Al reemplazar, el archivo anterior se borra después de guardar el nuevo; si guardar falla, se borra el nuevo
    - Cache-Control immutable: cada subida tiene key nueva, así el CDN y el navegador cachean para siempre
  - Tests
    - createTestApp reemplaza los discos por InMemoryDisk (sin red ni disco en e2e)
    - Unit: la factory arma LocalDisk o S3Disk con la config de R2; falta de variables con s3 = error al arrancar
    - E2e avatar: sube PNG → URL pública; reemplazo borra el anterior; DELETE; PNG renombrado a .jpg sigue siendo PNG; texto con extensión .png → 415 y nada guardado; >2 MiB → 413 y nada guardado; sin archivo → 400; sin token → 401
    - OpenAPI: rutas en EXPECTED de openapi.e2e-spec, openapi:export
  - Docs
    - architecture.md: sección Files (cómo un módulo sube un documento o imagen: @UploadFile, disco public o private, url o signedUrl, discardOnError)
    - guide.md: variables de entorno y alta de R2 (dos buckets, dominio público para el public, token API con permisos de objeto, regla de ciclo de vida)
  - Out of scope: subida directa con signedUpload, redimensionar imágenes, logo de empresa (T7).
- L12 (evidence, T3): worker implemented every L11 item (deviations: signing key checked by the storage factory at startup rather than env.validation, so openapi:export keeps working; local URLs on `http://localhost:${PORT}`; public route `public/*key` because keys contain `/`; `file_required` checked in the upload interceptor; `.env.example` not touched by safety policy). Independent verify: L11 all met, security probes pass (no escape from the public disk, tampered/expired signatures 403, s3 → 404, type from bytes, 413 stores nothing, discardOnError works). Findings fixed by the parent: helmet's `Cross-Origin-Resource-Policy: same-origin` blocked cross-origin embedding → both file routes answer `cross-origin` (RED/GREEN in test/storage.e2e-spec.ts, plus path-escape and expired-signature regression tests); deploy outage for deployments without the storage variables → docs/guide.md callout; smoke project env gets STORAGE_SIGNING_KEY; `config` → `configService` in FilesController; tsc errors in storage.config.spec.ts. Left: multer "Too many files"/"Unexpected file field" 400s have no `code`; deploy/compose.yml and scripts/deploy.sh have no preflight check for the storage variables; docs/access-control.md does not list the avatar routes; smoke suite not run (needs Redis). Checks: tsc, lint, unit 230/230, e2e 320/320, openapi:check.
- L13 (user, verbatim): "Te pedi que lo pienses para R2 de claudflare, no para S3 de aws" — after the explanation that R2 is used through its S3-compatible API (S3Disk with the R2 endpoint, no AWS SDK) and the offer to rename the config to R2_* variables: "estonces esta bien, si funciona igual para r" dejalo asi, reviso un poco mas y te confirmo commit". Decision: keep the generic S3__/AWS__ configuration. T3 stays uncommitted until the user confirms.
- L14 (evidence, T3): native review review-f155051296a37bef on 3dee78a: approved and acknowledged (4 lenses). Advisories, non-blocking, later work: R2-avatar-types-duplication (AVATAR_TYPES repeats IMAGE_TYPES; 2 MiB hardcoded in the OpenAPI description and tests); R2-s3-empty-fallbacks (`?? ''` for S3 credentials/buckets hides the dependency on env validation); R3-001 (multer LIMIT_FILE_COUNT / LIMIT_UNEXPECTED_FILE not mapped to a `code`, untested); R3-002 (removeAvatar delete-failure path untested); R4-replace-avatar-orphan (old file orphaned if the delete fails after commit; no retry/sweep); R4-startup-signing-key (rollout hazard, documented).
- L15 (user, verbatim): "Dame el plan de T4 y T5". Plan shown as editable checklist plan-t4-t5; awaiting approval.
- L16 (user, decision): the user checked every item of plan-t4-t5 v2 without edits = plan approved, including the three decisions (refreshToken out of the body by default with `X-Auth-Transport: body` for non-browser clients; SameSite lax by default; default order createdAt descending). Approved plan verbatim:
  T4 (refresh token in an httpOnly cookie; risk items 2 and 3; own commit, BREAKING CHANGE):
  - Dependency cookie-parser (+ @types) registered in src/configure-app.ts.
  - New env in env.validation.ts: REFRESH_COOKIE_SAME_SITE (lax|strict|none, default lax), REFRESH_COOKIE_DOMAIN (optional, e.g. .example.com for app.* and api.*), REFRESH_COOKIE_SECURE (default true in production). none requires secure=true.
  - Cookie refresh_token: HttpOnly, Secure, SameSite from env, Path=/auth, Max-Age = refresh lifetime (30 days). Helper in src/modules/auth/utils/refresh-cookie.ts.
  - Every response that issues a pair sets the cookie: sign-up, sign-in, refresh, change-password, change-email/confirm.
  - Decision: the body no longer carries refreshToken (only accessToken + expiresIn). A non-browser client (mobile, CLI) sends header X-Auth-Transport: body and gets refreshToken in the body and no cookie.
  - POST /auth/refresh and /auth/sign-out read the token from the cookie; without a cookie, from the body (refreshToken becomes optional). Neither -> 401 as today.
  - sign-out, sign-out-all and an invalid/reused refresh clear the cookie (Set-Cookie with Max-Age=0).
  - CSRF: if the token comes from the cookie and the request has an Origin outside CORS_ORIGINS -> 403 origin_not_allowed (no Origin is accepted: server-side calls from Next SSR).
  - OpenAPI: cookie documented (ApiCookieAuth / Set-Cookie header), X-Auth-Transport, refreshToken optional; openapi:export.
  - e2e tests (test/auth.e2e-spec.ts): cookie attributes, refresh with the cookie only and rotation, reuse -> 401 and cookie cleared, sign-out clears, disallowed Origin -> 403, body mode, body without refreshToken by default. Env unit test (SameSite none without secure).
  - Docs: guide.md (frontend auth: cookie + credentials: 'include', SSR, domains), architecture.md, access-control.md.
    T5 (default order, sort and q in pagination; cursor format unchanged: after stays the id of the last item; changes default order of 3 lists, item 3):
  - Decision: default order createdAt descending (newest first), tie broken by id. Today it orders by id (uuid v4 -> random order).
  - PaginationQueryDto adds q (trim, max 100, optional) and sort; factory PaginationQuery(['createdAt','name']) for lists with more fields. Format sort=name / sort=-name; a field not allowed -> 400.
  - pageWindow() also returns { sort: { field, direction }, q }; generic Drizzle helpers in platform/pagination/utils: orderBy and keyset (col, id) > (subquery of the after item), importing no modules.
  - after of an item that does not exist (or of another company) -> 400 invalid_cursor.
  - Apply to the 3 lists: /companies (sort createdAt|name, q by name), /users (members: membership createdAt|name|email, q already exists), /users/invitations (createdAt|email, q by email).
  - Index migration (db:generate --name=list_sort_indexes): companies(created_at,id), memberships(company_id,created_at,user_id), invitations(company_id,created_at,id).
  - Tests: unit for pageWindow/sort; e2e per list: default order, sort asc/desc per field, cursor walking every page without repeating or skipping, page with sort, q, invalid sort 400, invalid_cursor; isolation intact.
  - Docs: pagination standard in architecture.md, guide.md, AGENTS.md; openapi:export.
- L17 (evidence, T4+T5): parallel workers in linked worktrees oi-nest-t4 (feat/t4-refresh-cookie) and oi-nest-t5 (feat/t5-list-sort), uncommitted. T4: all L16 items; deviations accepted by independent verify: sign-up sets no cookie (issues no pair), 401 `missing_refresh_token` with neither token, clearing ignores X-Auth-Transport, same-origin frontends must list their origin in CORS_ORIGINS, POST /invitations/accept also uses the cookie (parent decision: it issues a pair). Verify finding fixed: X-Auth-Transport: body with a cookie token leaked the refresh token (httpOnly bypass) -> cookie token always rotates into the cookie; regression tests for 12 Origin cases, cookie-over-body, env cookie attributes e2e, env rules; empty SAME_SITE = lax; logger redacts cookie/set-cookie. Worker checks: lint 0, unit 242/242 (--maxWorkers=4), e2e 355/355, openapi:check. T5: all L16 items; verify: S4 met, keyset walks complete with ties and case-only names, cross-company cursor = 400 invalid_cursor, wildcards escaped, migration only 3 indexes. Parent fixed advisory wording (members createdAt = membership creation; renames can move items). Open advisories: PaginationQuery includes q by default (future lists could silently ignore q); plain CREATE INDEX locks writes on big tables. Parent checks T5: tsc, lint 0, unit 255/255, e2e 354/354, openapi:check.
- L18 (evidence, T4+T5): committed on branches and merged into main (5298bcb T4, bffbc79 T5, merge 2b94a27); main checks: tsc, lint 0, unit 267/267, e2e 389/389, openapi:check. Combined review exceeded the native context budget; reviewed per commit in detached worktrees. T4 review review-42f7503f842004e1 approved, advisories: R1-001 login CSRF/session fixation (cookie-issuing routes never check Origin; a cross-site form POST to /auth/sign-in, /invitations/accept or /auth/refresh with a body token sets the attacker's refresh token in the victim's cookie; Nest's default urlencoded parser makes it reachable) -> fix as follow-up; R2-001 duplicated ORIGIN_NOT_ALLOWED / MISSING_REFRESH_TOKEN constants; R2-002 import order and user->authUser renames; R2-003 interceptor map typed as TokenPair; R3-001 cookie-over-header priority untested on issue routes; R3-002 no unit test for AuthService refresh/signOut with undefined. T5 review review-60ede61e4300b3f2 approved, advisories: R2-001 member DTO imports INVITATION_SORTS from a repository; R2-002 afterItem/sortKeys duplicated across 3 repositories; R3-001 no functional index for lower(name)/lower(email) sorts; R3-002 cursor existence check and page queries not in one snapshot (rare spurious invalid_cursor under concurrent deletes).
- L19 (user, decision): fix T4 advisory R1-001 with "Origin check + API solo JSON (recomendado)": a response that would set the refresh cookie, with an Origin present and outside CORS_ORIGINS, answers 403 origin_not_allowed and sets nothing (no Origin and X-Auth-Transport: body unaffected); and the urlencoded body parser is disabled API-wide (JSON only).
- L20 (evidence, R1-001 fix, uncommitted on main): RefreshCookieInterceptor refuses with 403 origin_not_allowed, before the handler, any request with an Origin outside CORS_ORIGINS that reads or would set the cookie (sign-in, refresh, change-password, change-email/confirm, invitations/accept); no Origin and body mode without cookie unaffected. App created with APP_OPTIONS { bodyParser: false } (main.ts, test-app.ts, redis.smoke-spec.ts) and configureApp registers only the JSON parser: a urlencoded sign-in now answers 400 and signs nobody in. Checks: tsc, lint 0, unit 267/267, e2e 401/401, openapi:check. Smoke suite not run (needs Redis).
- L21 (user, verbatim): "Has el commit y luego guarda todos los WARNING y SUGGESTION que no te he dicho como abordar, en un .md no hagas comit de este md". R1-001 fix committed as 3103e01 (native review declined by the user). Pending review findings written to odd/later/review-findings.md (untracked, never committed).
- L22 (user + evidence, T7): "Creo que el T7 me parece sencillo, hay algo de logica de negocio importante de deba revisar?, sino procede y luego reviso". Exploration: T7 already exists: PATCH /companies/:id (name, slug) needs `company.edit` with X-Company-Id equal to :id (403 company_mismatch otherwise); the company Admin is a system role that holds every company permission; the platform admin can rename any company; 409 slug_taken; covered in test/companies.e2e-spec.ts (Admin renames own company only, platform admin, 403 without company.edit, 409) and test/isolation.e2e-spec.ts; documented in docs/access-control.md. No code change. Open optional idea: company logo through the T3 storage module.
- L23 (user, verbatim): "Quiero que quede un historial de slugs, no se si necesariamente en otra tabla, podria ser un json dentro de la misma tabla, tambien agrega un campo de logo y eliminacion de logo de empresa". Plan shown as editable checklist plan-t7-slug-logo (recommends a company_slugs table over JSON); awaiting approval.
- L24 (user, decision): every item of plan-t7-slug-logo v2 checked without edits = plan approved. Approved plan verbatim:
  Slug history (risk: schema migration, item 1, and slug uniqueness across companies):
  - Decision: table company_slugs (slug PK, company_id FK cascade, created_at) instead of JSON in companies. Reason: an old slug must stay unique across companies (otherwise another company takes it and the old link points to it) and looking up an old slug needs an index; JSON gives no uniqueness across rows.
  - A slug used once stays reserved forever for its company: creating or renaming to a current or historical slug of another company -> 409 slug_taken; the same company may go back to one of its earlier slugs.
  - PATCH /companies/:id with a new slug: in one transaction stores the previous one in company_slugs and updates companies.slug. Derived slugs (nextFreeSlug) also skip historical ones.
  - GET /companies/by-slug/:slug (@Can.Anyone): resolves a current or historical slug to { id, current slug, name, logoUrl, redirected: boolean }. Only if the caller is an active member of that company (or the platform admin); otherwise 404 like a missing one, without revealing that it exists.
  - The company response does not expose the history (only the current slug); the frontend redirects when redirected=true.
  - Migration db:generate --name=company_slug_history (new table, compatible with the previous version).
    Company logo:
  - Column companies.logo text not null default '' (stores the key, like users.avatar); in the same migration.
  - PUT /companies/:id/logo (multipart, field logo): company.edit + X-Company-Id = :id (403 company_mismatch). jpeg/png/webp, max 2 MiB, public disk, keys logos/<uuid>.<ext>, Cache-Control immutable; deletes the previous one after saving (discardOnError if it fails).
  - DELETE /companies/:id/logo: same permissions; sets '' and deletes the file.
  - Every company response (GET /companies, :id, mine, PATCH, POST, by-slug) returns logoUrl (public URL or '').
  - Reuse the T3 presets (IMAGE_TYPES, size) instead of duplicating the avatar ones.
    Tests e2e: slug history and reservation (including across companies and going back to an own slug), by-slug current/historical/non-member/missing, logo put/replace/delete/415/413/403, logoUrl in every response; isolation.e2e-spec for the 3 new routes.
    Docs: access-control.md, guide.md, architecture.md; openapi:export.
- L25 (evidence, T7b): worker implemented every L24 item. Deviations accepted by independent verify: company_slugs also holds the current slug, plus custom idempotent backfill migration 20261217162350_backfill_company_slugs; by-slug hides a deactivated company from its members (platform admin still sees it); PUT logo checks UUID and company_mismatch inside discardOnError (pipes run after the upload); logo/avatar types = IMAGE_TYPES minus avif, 2 MiB. Verify follow-ups applied: rename writes companies before company_slugs (same lock order as create, avoids create/rename deadlock), /companies/mine selects logo in memberCompanies (no extra query), probe regression tests P1-P5 and migration idempotence/compatibility tests. Remaining advisories moved to odd/later/review-findings.md. Checks: tsc, lint 0, unit 276/276, e2e 440/440, openapi:check, db:generate no changes. A first worker follow-up failed on a provider rate limit with no edits; relaunched.
- L26 (user, T6): "Quiero ir por el T6 ahora, dame el plan de implementacion". Plan shown as checklist plan-t6-leave. Answers: backfill/marking: "tiene que tener un marca en el campo de miembro" (mark on the membership: memberships.bound instead of users.home_company_id); effect: "Se borra (recomendado)" (membership and its roles deleted); last company: "Sí (recomendado)" (may leave the last company). Pending: confirm the backfill heuristic for existing members and approve the plan.
- L27 (user, decision): every item of plan-t6-leave v3 checked without edits = plan approved, backfill heuristic included. Approved plan verbatim:
  Mark company-bound users (risk: migration item 1, permissions item 2):
  - Column memberships.bound boolean not null default false: mark on the membership that the user belongs to that company (instead of users.home_company_id).
  - bound=true only when accepting an invitation creates the account (the email had no user). Sign-up, admin:create and inviting an existing user leave false.
  - Existing: bound=true for whoever created no company and has a single membership (idempotent custom migration); the rest false.
  - GET /users and /users/:userId return bound: boolean, so the Admin knows who cannot leave.
    POST /companies/:id/leave:
  - @Can.Anyone + X-Company-Id = :id (403 company_mismatch, with companyInPath). Without an active membership -> 403 not_a_member (global guard).
  - If the membership has bound=true -> 403 company_bound "You cannot leave the company your account belongs to".
  - If they hold the Admin role and no other active Admin remains -> 409 last_admin. Lock company -> membership -> roles in one transaction (AGENTS.md order).
  - Effect: the membership and its roles are deleted; to come back they need a new invitation. tokenVersion untouched: access ends because every request with X-Company-Id checks the membership.
  - May leave their last company: the account stays with no companies (/companies/mine empty) and may come back by invitation.
  - Response 204 without body.
    Tests e2e: leaves ok and loses access (403 not_a_member afterwards), company_bound 403 with rows unchanged, last_admin 409, company_mismatch, can come back only with a new invitation; isolation.e2e-spec for the route; unit for the backfill and for bound on accept.
    Docs: access-control.md (Invitations and memberships), guide.md; openapi:export.
- L28 (evidence, T6): worker implemented every L27 item. Deviations accepted by independent verify: otherActiveAdmins moved from MemberRepository to RoleRepository (a CompanyModule -> MemberModule import would form a module cycle; parent updated AGENTS.md:48); no X-Company-Id -> 400 company_required (required-header contract), a mismatched header -> 403 company_mismatch; the backfill ignores invited rows (neither counted nor bound). Verify follow-ups applied: the backfill also skips platform admins (L27 says admin:create never binds), migration spec seeds platform admin / invited-only / disabled-only rows, probe e2e tests P1-P6, docs state the backfill rule and the rollout window (accounts created by the previous version get bound=false). Remaining advisories in odd/later/review-findings.md. Checks: tsc, lint 0, unit 281/281, e2e 455/455, openapi:check, db:generate no changes.
- L29 (user + evidence, T6): "has commmit y has la revision de Gentle AI". Committed 53283f4. Gentle AI review review-d9b1ebe067629bc9 (risk, resilience, reliability; consent granted by the user) approved and acknowledged, 4 non-blocking advisories (R3-001..R3-003, R4-001) recorded in odd/later/review-findings.md.
- L30 (user, T8): "Vamos con T3, dime el plan y para aprobar, si un usuario pertenece a una sola empresa en donde no es admin, oseea que un admin lo creo y solo pertenece a esa empresa entonces no puede eliminar su cuenta" ("T3" read as T8, delete own account). Plan shown as checklist plan-t8-delete-account; awaiting approval.
- L31 (user, decision): every item of plan-t8-delete-account v2 checked without edits = plan approved (bound blocks even when the user is also in other companies). Approved plan verbatim:
  DELETE /auth/me with body { password } -> 204 and clears the refresh_token cookie (risk: irreversible data item 1, auth item 2):
  - Requires the current password: wrong -> 401 invalid_password, no changes.
  - If they have a membership with bound=true (an admin created them for that company) -> 403 account_bound "Your account belongs to a company: ask its Admin". Applies even when they are also in other companies.
  - If they are the last active Admin of a company that has other active members -> 409 last_admin (must appoint another Admin first). Locks company -> membership -> roles.
  - Companies where they are the only active member (for example their personal company): deactivated (active=false), not deleted.
  - The platform admin cannot delete themselves through this route -> 403 platform_admin.
    Effect: soft delete in one transaction:
  - Column users.deleted_at timestamptz null (migration user_deleted_at, compatible with the previous version).
  - email -> deleted+<id>@invalid, username -> deleted-<id>, empty password (never validates), verified=false, tokenVersion+1 (ends every session). The email and username become free to register again.
  - name is kept: everything that stores created_by / invited_by (companies, invitations, and the future audit) keeps showing their name.
  - Their memberships and roles are deleted, and the pending invitations addressed to their email; the invitations they sent are kept.
  - The avatar file is deleted after the commit.
  - Afterwards: sign-in with the old email -> 401 as invalid credentials; refresh and access token -> 401.
    Tests e2e: deletes ok and loses all access, wrong password, account_bound, last_admin, personal company deactivated, platform_admin, reusable email, name kept in created_by; isolation; unit of the migration.
    Docs: access-control.md (Authentication), guide.md; openapi:export.
- L32 (evidence, T8): worker implemented every L31 item. Deviations accepted by independent verify: rate limit 5/min (429); password checked before platform_admin; a bound membership blocks whatever its status; accepted invitations kept with the old email (history, no access); the user's email tokens deleted and avatar key cleared (pre-deletion reset/verification links fail); a company is deactivated when the user is its only active member even if not its Admin; PendingInvitationResponseDto.invitedBy description updated. Verify follow-ups applied: deleteAccount locks the user's companies (id order) before the user row, same direction as invite, re-reads memberships and restarts (max 3 attempts, then 500) if a membership appeared in an unlocked company; findPassword skips deleted users; probe e2e tests P1-P5. Remaining advisories in odd/later/review-findings.md. Checks: tsc, lint 0, unit 287/287, e2e 474/474, openapi:check, db:generate no changes.
- L33 (user, T8): "El correo puede quedar asi, has commit y revision" (accepted invitations keep the original email: T8-privacy accepted as is). Committed c68bb80; Gentle AI review requested.
- L34 (evidence, T8): Gentle AI review review-36db301c952a04d4 (risk, resilience, reliability; consent granted) approved and acknowledged. The first reliability capture was refused at admission (unknown field severity_rationale); the provider reoffered the slot and the rerun was admitted. 3 non-blocking advisories (T8-R3-001, T8-R3-002, T8-R4) recorded in odd/later/review-findings.md.
- L4 (evidence, T1): root cause: `bun run` and `ConfigModule.forRoot` load the local env file for every variable the e2e project did not set. Fix: `test/support/e2e-env.ts` + `test/setup-e2e.ts` pin every defaulted variable to its code default (NODE_ENV=test, TRUST_PROXY empty); e2e project `maxWorkers: '25%'`, `hookTimeout: 30_000` (boot median 14.6 s at 31 workers vs 2.3 s at 8). Parent re-ran plain `bun run test:e2e`: 279/279.
