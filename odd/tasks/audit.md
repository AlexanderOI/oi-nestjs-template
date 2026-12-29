# Audit log

Records who did what, with the data before and after, through one generic event that never affects the endpoint, and lets a company read its own records.
Work on `main`. No commits unless the user asks.

## Specs

- S1 Table (L1): "Quiero un tabla que guarde lo siguiente: El usuario que realizo la accion. El nombre de la accion, debe ser unico, por ejemplo una accion seria DELETE_USER o UPDATE_USER. Una descripcion de la accion que se muestre de forma amigable al usuario del front. Una columna jsonb que guarde el antes y otro que guarde el despues de los datos. la fecha y hora minuto y segundo en que se realizo la accion, en una columna".
  - One table `audit_logs`: `id` uuid PK, `user_id` uuid null (FK users, set null), `action` text, `description` text, `before` jsonb null, `after` jsonb null, `created_at` timestamptz (when the action happened, not when the row was inserted), `company_id` uuid null (FK companies, cascade), `entity_id` text null (id of what was affected).
  - Indexes `(company_id, created_at, id)` and `(company_id, user_id, created_at)`. Insert only, except L8's erasure of a deleted account's email.
- S2 Catalog: action names are the members of the `AuditAction` enum, each with an English description ("Si por ahora en ingles"). The event is given the enum member, never a string (L5). The row stores the catalog's description.
  - Company: CREATE_COMPANY, UPDATE_COMPANY, UPDATE_COMPANY_LOGO, DELETE_COMPANY_LOGO, DEACTIVATE_COMPANY, REACTIVATE_COMPANY, LEAVE_COMPANY
  - Users: INVITE_USER, RESEND_INVITATION, CANCEL_INVITATION, ACCEPT_INVITATION, UPDATE_USER_ROLES, DEACTIVATE_USER, REACTIVATE_USER, RESET_USER_PASSWORD
  - Roles: CREATE_ROLE, UPDATE_ROLE, DELETE_ROLE
  - Own account ("si registra las acciones propias de la cuenta"): UPDATE_PROFILE, UPDATE_AVATAR, DELETE_AVATAR, CHANGE_PASSWORD, CHANGE_EMAIL, DELETE_ACCOUNT
- S3 Event (L1): "El registro de auditoria no debe afectar en nada a los endpoints por lo que debe ser asincrono y si falla no debe fallar el endpoint, puede ser un evento y que se pasen los datos en un json, un unico evento debe ser capaz de soportar todos lo registro de auditoria por lo que debe ser generico".
  - `AuditService.record({ action, userId, companyId, entityId, before, after })` returns void, never throws and is never awaited; it emits the single event `audit.record` (`@nestjs/event-emitter`). One listener inserts the row; a failure (serialization included) is only logged, without the before/after data in the log.
  - The response does not wait for the insert. On shutdown, records in progress are saved before the database closes, with a bounded wait.
- S4 Content.
  - Emitted only after the transaction commits, only for actions that succeeded. When before and after are both given and equal, nothing is recorded; an action that was a no-op (deactivating a disabled member) records nothing.
  - `before` is null when something was created, `after` null when it was deleted.
  - Never a password, hash or token: callers pass explicit public fields, and AuditService also removes sensitive keys at any depth.
  - CHANGE_PASSWORD and RESET_USER_PASSWORD carry null before and after. DELETE_ACCOUNT's before holds only the name, never the email or username.
  - INVITE_USER, RESEND_INVITATION and CANCEL_INVITATION use the invitation's id as entity_id and never tell whether the email has an account.
  - Own-account actions have company_id null, so no company sees them.
- S5 Read API ("Incluye la apu de consulta"), company-scoped by X-Company-Id, permission `audit.view` (new company permission; the Admin role holds it):
  - `GET /audit-logs`: standard pagination, newest first, filters `action`, `userId`, `from`, `to`. Items `{ id, action, description, user: { id, name } | null, entityId, before, after, createdAt }`. A deleted account keeps showing its name.
  - `GET /audit-logs/actions`: `{ action, description }[]` of the actions a company can see (own-account ones excluded).

## Tasks

- T1 [S1 S2 S3 S4] audit module core: schema, migration, catalog, AuditService, listener, shutdown drain, unit tests. Status: done (L4). Risk: none. Commit: f7b2bab (recording), 343ba66 (read API)
- T2 [S3 S4] record the events from role, member, invitation, company and auth services, with e2e tests per action. Risk: item 3 (services other behavior uses). Status: done (L4). Commit: f7b2bab (recording), 343ba66 (read API)
- T3 [S5] read API, permission, isolation tests, docs, OpenAPI. Risk: item 2 (permissions). Status: done (L4). Commit: f7b2bab (recording), 343ba66 (read API)

## Log

- L1 (user, verbatim): "Todo esto aun no lo quiero, lo anotare yo en mis notas para luego, no lo anotes en el proyecto, quiero iniciar con la auditoria

Quiero un tabla que guarde lo siguiente
El usuario que realizo la accion
El nombre de la accion, debe ser unico, por ejemplo una accion seria DELETE_USER o UPDATE_USER
Una descripcion de la accion que se muestre de forma amigable al usuario del front
Una columna jsonb que guarde el antes y otro que guarde el despues de los datos
la fecha y hora minuto y segundo en que se realizo la accion, en una columna

El registro de auditoria no debe afectar en nada a los endpoints por lo que debe ser asincrono y si falla no debe fallar el endpoint, puede ser un evento y que se pasen los datos en un json, un unico evento debe ser capaz de soportar todos lo registro de auditoria por lo que debe ser generico, anqyes de empezar con el codigo quiero que crees un plan de implementacion y me muestres las tablas que creas conveniente crear"

- L2 Plan shown (gentle_ui audit-schema, plan-audit). One table plus a catalog in code instead of an actions table: a missing catalog migration would silently lose records. In-process event instead of the Redis queue: a crash between commit and insert loses that record; accepted.
- L3 (user, verbatim): "1 - si registra las acciones propias de la cuenta
  2 - Si por ahora en ingles
  3 - Incluye la apu de consulta"
- L4 (evidence): T1-T3 implemented by workers, uncommitted. Parent fix: INVITE_USER and RESEND_INVITATION are recorded before queueing the email, since the invitation is already saved. Independent verify: S1-S5 met; one doc blocker (the guide said failed requests are never recorded) fixed; record() no longer throws on a throwing getter. Accepted as is: a company sees the platform admin's name when they deactivate it; user names are read live; UPDATE_PROFILE's before comes from the request's user; an account deletion leaves no record in its companies; a password set through the emailed link is not recorded; inserts have no timeout. Not verified: real PostgreSQL, Redis smoke. Native review pending the user's decision.
- L5 (user, verbatim): "Veo que estas utilizando lo 'UPDATE_COMPANY_LOGO', como strings, quiero que uses un enum en lugar de strings asi en el json que se pasa al evento, luego inicia la revision de gentle ai". AuditAction is now an enum; AUDIT_DESCRIPTIONS holds the descriptions.
- L6 (evidence, native review): review-10ded047819010e1 over a bad slice (module without the services that record) ended escalated: R3-no-audit-producers, not fixable with docs alone. Re-sliced with the user's consent: part 1 = recording (module, services, tests), part 2 = read API and docs. Part 1 review-2fb295c68bacb84f approved. Advisories fixed: a lost insert is logged with user, company, entity and time; INVITE_USER on company creation is recorded before queueing the email; the repeated deactivation body is tested. Open: R1-001, CHANGE_EMAIL and ACCEPT_INVITATION rows keep the real email after the account is deleted; R4-002, the shutdown timeout logs only a count; R4-003, the exact total grows with the history.
- L7 (evidence, native review): part 2 review-c45782a13e148cdd approved. Doc advisories fixed after it (slug example, `after` description, null before/after of a password reset). Open: R1-001, a deleted account's email stays readable to audit.view holders in ACCEPT_INVITATION rows (needs the user's decision); R2-004, AuditService/AuditLogService names.
- L8 (user, verbatim): "Has los commits y luego has el punto 1". Commits f7b2bab (exactly the tree approved as part 1) and 343ba66. Point 1: deleting an account sets its email to null, in the deletion's transaction, in CHANGE_EMAIL and ACCEPT_INVITATION rows and also in the invitation rows (INVITE_USER, RESEND_INVITATION, CANCEL_INVITATION) that carried the same address, since they show it too. The independent verify broke the first version (an earlier address could survive; another holder of the same address lost its data). Now every address the account has had is taken from its CHANGE_EMAIL rows with the period it held it, and invitations of other holders before or after are kept. Accepted: a record still being written when the deletion commits keeps the address; the update may scan the table.
- L9 (evidence): commit b4638a8, native review review-200726c0b35ae719 approved. Open advisories: earlier addresses depend on CHANGE_EMAIL rows, which are best effort (R3-002, R4-002, R1-lossy; now stated in the guide); cancelling a leftover invitation to an earlier address after the deletion records it again (R3-001; stated in the guide); the email comes from the authenticated user, not the locked row (R1-stale); no index bounds the erasure while the company locks are held (R4-001); resend branch without its own test (R3-003).
