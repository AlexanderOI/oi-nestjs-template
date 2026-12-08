# Feature: companies

Multi-company core: companies, memberships, company-scoped roles, active company per request, invitations, self-service companies. Goes before `odd/tasks/users-roles-crud.md`, which builds on it.
Status: approved, in progress. Work on `main`, one commit per task, no push.

## Specs

- S1 Model (L2): one global account per person (`users`: one email, one password), "Sí, con roles distintos en cada una"; data in the same database with `company_id`, "Misma base, columna company_id". Tables: `companies` (id, name, slug unique, active, created_at); `memberships` (company_id, user_id, status invited|active|disabled, invited_by, created_at); `roles.company_id` with unique (company_id, name); `membership_roles` (company_id, user_id, role_id) replacing `user_roles`, with a composite FK so a role always belongs to the membership's company; `invitations` (company_id, email, token_hash unique, expires_at, accepted_at). Each company has its own system `Admin` role (all company permissions, read-only, not deletable).
- S2 Platform admin (L2): "Sí, admin de plataforma + Admin por empresa". `users.is_platform_admin`; sees every company and can deactivate/reactivate any; no company limit. The current global `admin` role becomes this flag (data migration); `bun run admin:create` creates the platform admin.
- S3 Active company: header `X-Company-Id` on every company-scoped request; `JwtAuth.validate()` checks an active membership in an active company and loads that company's permissions in the same query path (one user query + one join). Without the header only `/auth/*`, `/me/companies`, `POST /companies` and invitation acceptance work; a company-scoped route without it answers 400. Deactivating a membership in one company does not affect others.
- S4 Permission catalog split: platform permissions (`companies.*`) vs company permissions (`users.*`, `roles.*`); `@RequirePermission` evaluates company permissions in the active company.
- S5 Sign-up (L3): "si un usuario se registra se debe crear una conpañia propia con su username y el usuario puede gestionarlo". Public sign-up creates, in one transaction, the user, a company named after the username (slug from the username, `-2`, `-3`… suffix if taken), its Admin role, and an active membership with that role. Only public sign-up creates a personal company: "No, solo el registro público (Recomendado)". The company is independent afterwards: "Independiente: el Admin la renombra (Recomendado)" — changing the username does not rename it. `SIGNUP_ENABLED` flag from users-roles-crud S5 applies.
- S6 Create companies (L3): "el usuario tambien debe poder crear otras compañias". `POST /companies` for any signed-in user: creates the company, its Admin role and makes the caller its Admin. Limit: "Hasta 10, configurable por variable (Recomendado)" — `MAX_COMPANIES_PER_USER` (default 10) counts companies the user created; over it → 403 with a stable `code`; platform admin unlimited.
- S7 Manage company: its Admin (company permission `company.edit`) renames it (`PATCH /companies/:id`); deactivation by the platform admin. `GET /me/companies` lists the caller's active memberships with their role names.
- S8 Invitations (mechanism reused by users-roles-crud): single use, 72 h, only the token hash stored, resending invalidates the previous one. New email: accepting sets the password, marks the email verified, creates the membership, returns tokens. Existing account: accepting (signed in as that email) only activates the membership. Emails via the `mail` queue with an idempotent `jobId`.
- S9 Isolation: every repository method takes `companyId`; e2e tests with two companies prove no endpoint lists or changes another company's data.
- S10 Docs and OpenAPI: README, AGENTS.md (how to scope a new module by company), `X-Company-Id` documented as a header parameter, `docs/openapi.json` regenerated.

## Tasks

- T1 S1 S2 — schema, generated migration + data migration — Risk: item 1 — commit: d891945
- T2 S3 S4 — active company in validate() and permissions — Risk: item 2 — commit: 7ed5fda
- T3 S5 S6 S7 S8 — sign-up company, companies endpoints, invitations — Risk: item 2 — commit:
- T4 S9 S10 — isolation tests, docs, OpenAPI export — commit:

## Log

- L1 Answers to the multi-company questions: "Primero empresas, después el CRUD encima (Recomendado)"; "Sí, con roles distintos en cada una (Recomendado)"; "Misma base, columna company_id (Recomendado)"; "Sí, admin de plataforma + Admin por empresa (Recomendado)".
- L2 Plan proposed: X-Company-Id header, is_platform_admin flag, membership_roles with composite FK, invitations with token hash.
- L3 "Hay algo que quiero que agregues, si un usuario se registra se debe crear una conpañia propia con su username y el usuario puede gestionarlo, el usuario tambien debe poder crear otras compañias". Answers: "No, solo el registro público (Recomendado)"; "Hasta 10, configurable por variable (Recomendado)"; "Independiente: el Admin la renombra (Recomendado)". This replaces the earlier idea that only the platform admin creates companies.
- L4 "Has cada punto y no me ofrescas la revision de Gentle AI, quiero que lo hagas directamente hay, es una implementacion grande por lo que quiero que se revise con Gentle AI". Plan approved; run the Gentle AI review after each task commit without asking whether to review (provider consent still comes from the human).
- L5 T1 verify: S1, S2 met. Finding: the migrations drop `user_roles` while the previous version still serves (deploy.sh), so the old version answers 500 on authenticated requests until the new one starts — against the AGENTS.md "keep migrations compatible" rule. Parent decision: accepted, the template has never been deployed and has no data; an expand/contract split would also need to keep the old global admin role. Added the verifier's two migration regression tests.
- L6 T1 Gentle AI review (review-77bd6a895afabab2, 4 lenses) approved. Advisories: R1-001/R4 data loss of custom global roles (accepted in L5); R4/R3-003 old version 500 during deploy (accepted in L5); R2 "Created the admin" vs "platform admin" wording; R2 six it.todo tests return in T2; R3-001 interim: only platform admin has permissions until T2; R3-002 user:role always exits 1. Carry R2 wording, R3-001 and the it.todo tests into T2.
- L7 T2 verify (adversarial): S3, S4 met, no cross-company leak in 10 probes. Follow-ups applied: X-Company-Id lowercased (A1), 5 regression tests added (cross-company role FK, byte-identical 403s, public routes ignore header, repeated header 400, company Admin never gets platform permissions). Checks: tsc 0, lint 0 errors, unit 172, e2e 105 (--maxWorkers=4), openapi:check 0.
