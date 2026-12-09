# Feature: users-roles-crud

Endpoints for permissions (read-only list), roles CRUD with permission assignment, and company members (users) with role assignment and invitation links. Built on the multi-company feature (`odd/tasks/companies.md`, done): everything below happens inside the active company (`X-Company-Id`) unless it says platform.
Status: in progress (T1 done). Work on `main`, one commit per task (keep each under ~1500 changed lines so the Gentle AI review fits), no push. Gentle AI review after each task commit (L4 of companies.md).

## Specs

- S1 Permissions: "Permisos no se puede crear desde el front, solo se pueden pedir una lista". `GET /permissions` (company permission `roles.view`): the COMPANY catalog grouped by module, each permission with a readable label — "Agrupada por módulo, con una etiqueta legible por permiso (Recomendado)"; labels in English (L5: "Inglés"). Platform permissions are not listed. Read-only: no create/edit/delete route exists.
- S2 Roles CRUD: "Has el crud de roles y que se pueda asignar los permisos a los roles, no se puede eliminar el rol por defecto de Admin".
  - `GET /roles` (`roles.view`), `GET /roles/:id` (`roles.view`, with its permissions and member count), `POST /roles` (`roles.create`, `{ name, description?, permissions[] }`), `PATCH /roles/:id` (`roles.edit`, name/description/permissions replace), `DELETE /roles/:id` (`roles.delete`). All scoped to the active company; another company's role id → 404.
  - The system `Admin` role is read-only: "No, es de solo lectura (Recomendado)" — PATCH/DELETE on it → 403 with a stable code.
  - Deleting a role in use: "Se borra y se les quita a esos usuarios" (cascade through membership_roles). Must not leave the company without an admin: the Admin role cannot be deleted anyway.
  - Permissions must be in the company catalog (400 otherwise). Name unique per company (409).
- S3 Escalation: "No: solo puede otorgar permisos y roles que él mismo tiene (Recomendado)".
  - Creating or editing a role: every permission set on it must be held by the caller in this company; removing permissions the caller doesn't hold is also refused (they cannot touch what they cannot grant). Editing or deleting a role that holds permissions the caller lacks → 403.
  - Assigning or removing a role to a member (and roleIds in invitations): the caller must hold every permission of that role.
  - The Admin role is assigned or removed only by a holder of the Admin role or the platform admin: "Solo un Admin (Recomendado)".
  - The platform admin holds every company permission, so the rules never restrict it.
  - Stable 403 code for escalation refusals (e.g. `permission_escalation`).
- S4 Members (users of the company): "Has el crud de usuarios y que se pueda asignar los roles a ese usuario, no se le puede poner una contraseña sino que se envia un link para que que inicie sesion y coloque su contraseña".
  - `GET /users` (`users.view`): members of the active company (active, disabled and invited), paginated, search by name/email/username, with roles and status. `GET /users/:userId` (`users.view`).
  - `POST /users` (`users.create`, `{ email, roleIds[] }`): invites through `InvitationService.invite` — never a password; link valid 72 h, single use, resending invalidates the previous one. Accepting: password set, email verified, tokens returned; username derived from the email and changeable when accepting (already implemented in companies T3).
  - `POST /users/:userId/invitation` (`users.create`): resend a pending invitation.
  - `PUT /users/:userId/roles` (`users.edit`, `{ roleIds[] }`): replace the member's roles, with S3.
  - `POST /users/:userId/deactivate` and `/reactivate` (`users.delete` / `users.edit`): "Lo desactiva: no puede iniciar sesión, se cortan sus tokens, el historial queda; se puede reactivar (Recomendado)" — in this company only (membership `disabled`); the account and other companies are untouched (L5). Access ends at once because the membership is checked on every request: "cortar sus sesiones al instante" (answer 14) is met without bumping the global tokenVersion, which would sign the user out of every company. Re-inviting a disabled member uses reactivate (no 409 dead end).
  - `POST /users/:userId/password-reset` (`users.edit`): sends the existing reset-password link to the member's own email; the admin never sees or sets a password — answer 13. Only for members with an account (not pending invitations).
  - Company admins edit only what belongs to the company — "Solo lo de su empresa: roles y estado (Recomendado)" (L5): no endpoint edits name, username or email of the global account. Email change by the user themself is a separate feature: "Solo el propio usuario cambia su email (Recomendado)" (L5), replacing answer 12.
- S5 Safety rules: "Bloquear dejar el sistema sin admin" — per company: the last active holder of the Admin role cannot lose it, be deactivated, or have it removed by role deletion; nobody removes their own Admin role. "No: lo propio se hace desde /auth/me y change-password (Recomendado)" — the members endpoints refuse to act on the caller (roles, deactivate, password-reset) with a stable 403 code. Race-safe last-admin check (lock inside the transaction).
- S6 Sign-up flag: `SIGNUP_ENABLED` — done in companies T3.
- S7 Audit log: "Ahora no, queda anotado como pendiente (Recomendado)" — not implemented; listed as pending in README.
- S8 Isolation and docs: every new route added to `test/isolation.e2e-spec.ts` (other company's ids → 404, wrong header → 403), including the HTTP invite route (companies T4 review). README/AGENTS updated, OpenAPI regenerated.

## Tasks

- T1 S1 S2 S3 (roles part) S8 (roles routes) — permissions list, roles CRUD, escalation for roles — Risk: item 2 — commit: e337d61 (code+tests), 214f391 (docs)
- T2 S3 (members part) S4 S5 S8 (members routes) — members list, invite, roles, deactivate/reactivate, password reset, last-admin and self rules — Risk: item 2 — commit: 2458ac4 (src), 610a3c6 (tests), 5bc35d3 (docs)
- T3 S7 S8 — README/AGENTS pass, OpenAPI, audit-log pending note — commit:

## Log

- L1 "Bien, ahora quiero ir por los enpoins de roles, permisos y usuarios / Permisos no se puede crear desde el front, solo se pueden pedir una lista / Has el crud de roles y que se pueda asignar los permisos a los roles, no se puede eliminar el rol por defecto de Admin / Has el crud de usuarios y que se pueda asignar los roles a ese usuario, no se le puede poner una contraseña sino que se envia un link para que que inicie sesion y coloque su contraseña / Antes de implementar hasme preguntas de cosas que no estoy teniendo en cuenta sobre seguridad creacion de usuario y contraseña o escenarios que no te estoy contando"
- L2 Form answers (all recommended except 6 = cascade): escalation subset; admin_assign admins; lockout yes; self_edit no; admin_role_edit locked; role_delete_in_use cascade; user_delete deactivate; invite 72h; invite_flow verify_login; username derived; signup flag; email_change reverify; admin_reset yes; session_cut yes; perm_labels grouped; audit later. Note: "Sera multi-empresa, sin embargo esto pensaba implemtarlo en un nuevo feature, recomiendas ahcerlo ahora?"
- L3 Multi-company answers: "Primero empresas, después el CRUD encima (Recomendado)"; "Sí, con roles distintos en cada una (Recomendado)"; "Misma base, columna company_id (Recomendado)"; "Sí, admin de plataforma + Admin por empresa (Recomendado)".
- L4 "sigue con cruds" — companies feature done; start this one.
- L5 Multi-company conflicts resolved: email change "Solo el propio usuario cambia su email (Recomendado)" (replaces answer 12; separate feature); company admin edits "Solo lo de su empresa: roles y estado (Recomendado)"; permission labels "Inglés".
- L6 T1 verify (adversarial): S1, S2, S3 roles part, S8 roles routes met. Verifier regression tests added (Admin name in any case, invalid permissions, empty PATCH on Admin, isSystem/companyId ignored, no write route on /permissions). Advisories: caller permissions read once per request; unknown stored permissions are invisible and dropped on replace; a lower(name) unique index would replace the name lock. Checks: tsc 0, lint 0 errors, unit 200, e2e 201 (--maxWorkers=4), openapi:check 0. Committed in two slices (code+tests, docs+OpenAPI) to fit the review budget.
- L7 T1 Gentle AI review (review-411df0507044be48) approved. Advisories: concurrent same-name POST /roles and PATCH-vs-DELETE races unproven (PGlite serializes); PATCH description "" not tested; latent lock-order hazard (company row before role row — keep that order); memberCount subquery per (role, permission) row. Docs slice not reviewed (docs-only).
- L8 T2 verify (adversarial): S4, S5, S8 met; S3 BLOCKER: re-inviting an email replaced a pending invitation without checking the roles it dropped (a manager could strip Admin from a pending invitation). Fixed test-first: invite() takes the caller as grantor, locks the company row, checks given AND dropped roles in the same transaction. Advisories fixed: role ids lowercased ([id, ID] → 400), admin-triggered password reset throttled 3/hour per caller and gated like deactivate, resend without pending row → 409 not_invited. Checks: tsc 0, lint 0 errors, unit 204, e2e 230 (--maxWorkers=4), build 0, openapi:check 0. Committed in slices (src, tests, docs) to fit the review budget.
