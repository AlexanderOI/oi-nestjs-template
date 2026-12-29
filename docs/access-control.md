# Access control

How authentication, authorization, companies, roles, members and invitations are implemented, and the rules to keep when changing them. The invariants that must never be weakened are summed up in [AGENTS.md](../AGENTS.md#security-invariants-never-weaken); what the routes answer (endpoints, rules as users see them, error codes) is in [guide.md](guide.md#companies-roles-and-members).

## Contents

- [Authentication](#authentication)
- [Authorization](#authorization)
- [Companies](#companies)
- [Invitations and memberships](#invitations-and-memberships)
- [Granting permissions, roles and access](#granting-permissions-roles-and-access)
- [Scoping a module by company](#scoping-a-module-by-company)
- [First admin](#first-admin)

## Authentication

`@nestjs/authentication` with a global guard: **every route requires a bearer access token** unless it is marked `@Public()`; without one it answers 401 `missing_credentials` (the guard's `errorCode`). Do not write a custom guard, JWT logic or password hashing: extend what is in `src/modules/auth/`.

- Endpoints live in `src/modules/auth/auth.controller.ts` under `/auth`: `sign-up`, `sign-in`, `refresh`, `sign-out`, `sign-out-all`, `me` (`GET`, `PATCH`, `DELETE`), `me/avatar`, `verify-email`, `verify-email/resend`, `forgot-password`, `reset-password`, `change-password`, `change-email`, `change-email/confirm`.
- Access token: JWT signed with `JWT_SECRET`, 15 minutes. Refresh token: 30 days, stored in the database (`DrizzleRefreshTokenStore`, `auth/stores/`).
- The refresh token travels in the httpOnly `refresh_token` cookie (`Path=/auth`, options from `REFRESH_COOKIE_*`, `src/modules/auth/utils/refresh-cookie.ts`), never in the body unless the client sends `X-Auth-Transport: body`. A route that issues a pair (in any module: `POST /invitations/accept` too), reads the cookie or ends the session declares it with `@UsesRefreshCookie('issue' | 'rotate' | 'revoke' | 'clear')` (`auth/decorators/`), which applies `RefreshCookieInterceptor`; the handler reads the cookie with `@RefreshCookie()`. Never set or read the cookie by hand.
- CSRF: the cookie goes with any cross-site request, so `refresh` and `sign-out` refuse it (403 `origin_not_allowed`) when `Origin` is present and outside `CORS_ORIGINS`. A cross-site page could also plant its own session in the victim's cookie (login CSRF), so every route that would set the cookie (`sign-in`, `refresh`, `change-password`, `change-email/confirm`, `/invitations/accept`) refuses the same Origins before its handler runs: nothing is issued, rotated or stored. `RefreshCookieInterceptor` does both checks for any route with `@UsesRefreshCookie()`. Requests without `Origin` (servers, Next.js SSR) pass, and so does `X-Auth-Transport: body` without the cookie, which never sets it. The API parses only JSON bodies (and multipart on upload routes), so a plain HTML form cannot post credentials to it either. Every other route authenticates with the bearer header, which browsers never attach by themselves: keep it that way, and never accept the access token from a cookie.
- Get the signed-in user with `@CurrentUser() user: AuthUser` (`#/modules/authorization/auth-user`); it carries `isPlatformAdmin`, `platformPermissions`, and for the request's company (`X-Company-Id`) `companyId`, `roles` and `permissions` (null and empty without the header).
- Changing the password or signing out everywhere bumps `users.tokenVersion`, which invalidates older access tokens.
- `REQUIRE_EMAIL_VERIFICATION=true` refuses sign-in until the email is verified (403 `email_not_verified`). `SIGNUP_ENABLED=false` answers `POST /auth/sign-up` with 403 `signup_disabled`.
- Sign-up creates, in the same transaction, the user's personal company (named after the username, slug from it with a `-2`, `-3`… suffix when taken), its system `Admin` role and an active membership with it.

Deleting an account (`DELETE /auth/me`, `AuthService.deleteAccount()`):

- A soft delete: the `users` row stays with its `name` and `deleted_at` set, so every `created_by`/`invited_by` keeps naming it. `UserRepository.softDelete()` frees the email and username (`deleted+<id>@invalid`, `deleted-<id>`: neither passes sign-up validation), empties the password (`PasswordHasher.verify()` answers false for an empty hash) and the avatar, and bumps `tokenVersion`. The lookups below skip deleted rows within their single query, so `JwtAuth` stays at its two queries.
- Checked in order: the password (401 `invalid_password`), the platform admin (403 `platform_admin`), then in the transaction. Lock order: every company the account has a membership in, in id order (`CompanyService.lockAccountCompanies()`), then the user row, the direction inviting takes (the company, then a membership whose foreign key share-locks the user row); never the user row first. With the user row locked no membership can be added, so the memberships are read again (`CompanyService.releaseAccount()`): one in a company not locked throws `MembershipsChangedError` and `AuthService` starts the transaction again (3 attempts). Then any `bound` membership is refused (403 `account_bound`), and for each active membership the membership and its roles are locked after its company (the order of every change that can remove an Admin). With no other active member the company is deactivated; otherwise its last active Admin is refused (409 `last_admin`). Then every membership of the account goes, the pending invitations to its email (`InvitationService.dropPendingTo()`) and its email tokens.
- In the same transaction `AuditService.forgetEmails()` sets every address the account has had to null in its own audit records and in those of the invitations sent to it, in any company; the records stay. Records of whoever held the same address before or after are untouched.
- `findTokenOwner()`, `findCredentials()` and `findPassword()` skip deleted rows.
- After the commit: every refresh token is revoked and the avatar file deleted; the route clears the cookie (`@UsesRefreshCookie('clear')`).

Email change:

- `POST /auth/change-email` checks the password and emails a 24 h link to the new address. There is one `email-change` row in `email_tokens` per user, replaced under a user row lock and deleted by `change-password` and `sign-out-all`. A taken address answers the same 202 without sending.
- `POST /auth/change-email/confirm` (signed in as the requester) sets the email verified, notifies the old address with no link, bumps `tokenVersion`, revokes refresh tokens and returns a new pair to the confirming request. Pending invitations to the new email are not auto-accepted, and the account's `invited` memberships are deleted in the same transaction (`InvitationService.dropInvitedMemberships()`), leaving their invitations pending to the old address.

## Authorization

`@nestjs/authorization`, **deny by default**: a non-public route that declares no permission answers 403.

1. Add the module's actions to the catalog in `src/modules/authorization/permissions.ts`. Permissions inside a company (almost all of them) go in `COMPANY_PERMISSIONS`; `PLATFORM_PERMISSIONS` (`companies.*`) is only for what the platform admin does across companies:
   ```ts
   export const COMPANY_PERMISSIONS = {
     company: ['edit'],
     users: ['view', 'create', 'edit', 'delete'],
     roles: ['view', 'create', 'edit', 'delete'],
     audit: ['view'],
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

How a request gets its permissions:

- `JwtAuth` (`src/modules/auth/jwt-auth.provider.ts`) builds the `AuthUser` on every request with at most two sequential queries: the user with its `is_platform_admin` flag (`UserRepository.findTokenOwner()`), and only for a valid token (the user exists, its `ver` matches) that sends `X-Company-Id`, the access in that company (`RoleRepository.companyAccess()`, one join of company, membership, roles and permissions). Keep this path at that cost.
- The header must be a single UUID (else 400 `invalid_company_id`) and is lowercased, so `AuthUser.companyId` compares equal to ids from the database and path params.
- The membership must be `active` and the company active, else 403 `not_a_member` (also answered for an unknown company, so a non-member learns nothing) or `company_inactive` (only to a member).

Roles:

- Roles are rows in `roles` and belong to a company (`roles.company_id`, names unique per company); queries about them live in `RoleRepository` (`src/modules/role/`), never in `UserRepository`.
- Roles are stored with their permissions in `role_permissions`; stored permissions outside the company catalog are ignored.
- A member gets roles through `membership_roles`, whose composite foreign keys keep every role inside the membership's company.
- A system role (`roles.is_system`, the company's `Admin`) holds every company permission, computed, not stored. It is read-only (403 `system_role_readonly`).
- `audit.view` guards the company's audit log (`GET /audit-logs`, `GET /audit-logs/actions`). Its records show data of every module, so grant it like a permission to read all of them.
- A user with `users.is_platform_admin` has every platform permission, and every company permission in any active company, member or not.
- `/roles` manages roles with `roles.*` permissions and `/users` assigns them to members with `users.*` (`PUT /users/:userId/roles`).

## Companies

`src/modules/company/`.

- `POST /companies` (any signed-in user, no `X-Company-Id`) creates a company, its system `Admin` role and the caller's active membership with it, in one transaction.
- `MAX_COMPANIES_PER_USER` (default 10) counts the companies the user created (`companies.created_by`, the personal one included) and answers 403 `company_limit_reached` past it. The count runs after `SELECT ... FOR UPDATE` on the creator's `users` row (`UserRepository.lockForUpdate()`), so concurrent creates by one user queue and cannot exceed it.
- The platform admin has no limit and may send `adminEmail`: the company's Admin is then invited (`InvitationService.create()` inside the creation transaction), and the platform admin does not become a member.
- Slugs are 3-50 lowercase letters, digits and inner hyphens: a taken explicit slug is 409 `slug_taken`, a derived one gets the next free suffix (`slugsLike()` reads current and earlier slugs; the insert runs in a savepoint and is retried when taken).
- Every slug a company has had, its current one included, is a row of `company_slugs` (`slug` primary key, `company_id`), so a slug stays reserved for its company forever and an old link never leads to another company. The database decides: creating a company inserts into `companies` and then its slug there, and a rename, after locking the company row, updates `companies.slug` (unique too) and then reserves the new slug (`INSERT ... ON CONFLICT (slug) DO UPDATE ... WHERE company_id = <the same company>`, which returns nothing when another company holds it: 409 `slug_taken`, and the whole transaction rolls back). Both write `companies` before `company_slugs`, so a create and a rename to the same slug cannot deadlock; keep that order. A company going back to one of its earlier slugs finds it already reserved for itself. Never write `companies.slug` or `company_slugs` outside `CompanyRepository`.
- The database enforces the history for any other writer too (a script, manual SQL, the previous app version during a deploy): the `companies_reserve_slug` trigger (`drizzle/20261218015801_company_slug_reservation_trigger`, PL/pgSQL `reserve_company_slug()`), `AFTER INSERT OR UPDATE OF slug ON companies`, reserves the new slug and, on an update, the previous one for the company (`ON CONFLICT (slug) DO NOTHING`), and raises `unique_violation` (23505) when another company holds the new slug, so the statement fails and the app still answers 409 `slug_taken`. It runs inside the `companies` write, after its row lock, so the lock order stays companies then `company_slugs`; the app's own reservations that follow find the same rows and add none.
- `PATCH /companies/:id`, `PUT` and `DELETE /companies/:id/logo` need `company.edit` with `X-Company-Id` equal to `:id` (else 403 `company_mismatch`), checked by `companyInPath()` (`company/utils/company-in-path.ts`). The logo upload is stored before the handler runs, so that check and the save run inside `discardOnError()`: a refused upload leaves no file.
- `GET /companies/by-slug/:slug` (`@Can.Anyone()`, no header) resolves a current or earlier slug only for an active member of the active company, or the platform admin; anyone else gets the same 404 as for a missing slug, so nobody learns which slugs exist. The slug is trimmed and lowercased first (`HID-NEW` and `" hid-new "` find `hid-new`). One query (`CompanyRepository.findVisibleBySlug()`) matches the slug and the caller's active membership together, the same whether the slug is missing, hidden or visible, so its timing does not tell them apart either. It answers `redirected: true` for an earlier slug.
- The logo is stored as a key in `companies.logo` (like `users.avatar`) on the public disk; every company response answers `logoUrl`, never the key.
- `GET /companies/mine` lists the caller's active memberships in active companies. The platform admin lists (`GET /companies`, paginated), reads, deactivates and reactivates companies.

## Invitations and memberships

`src/modules/invitation/`. `InvitationService.invite(companyId, email, invitedBy, roleIds?, grantor?)` is the entry point for other modules (`POST /users` calls it with the caller as `grantor`).

Inviting:

- It stores only the SHA-256 hash of a random token (72 h).
- It replaces the pending invitation of the same company and email (its link stops working). A unique partial index on `(company_id, email) WHERE accepted_at IS NULL` keeps one per pair even under concurrent invites; emails are stored lowercased.
- It gives an existing account an `invited` membership and keeps the role ids on the invitation (granted on acceptance, those still in the company).
- It queues the `invitation` email with a `jobId` hashed from the link.

Accepting (`POST /invitations/accept`, optional bearer token, 10 per minute):

- The token is checked first: unknown, used, expired, replaced, or of a deactivated company is the same 400 `invalid_invitation`.
- A new email needs `password` (400 `password_required`) and gets a verified account, no personal company, and a token pair. Its membership is `bound` (`memberships.bound`): the account belongs to that company and cannot leave it.
- An existing account must be signed in as that email (401 `sign_in_required`, 403 `invitation_email_mismatch`) and only gets its membership activated, never bound. Sign-up and `admin:create` never bind either.
- The claim is one conditional `UPDATE ... WHERE accepted_at IS NULL AND expires_at > now()` in the acceptance transaction, so a token is used once.

Managing:

- `InvitationService.page()` lists pending invitations with the same fields whether or not the email has an account.
- `InvitationService.cancel(companyId, invitationId, grantor)` (`DELETE /users/invitations/:invitationId`) locks company, invitation, then roles, checks `assertMayAssign()` on the roles it drops, and deletes the invitation and only an `invited` membership.
- `InvitationService.resend()` (`POST /users/invitations/:invitationId/resend`, expired ones included) does the same checks and replaces the token.
- An `invited` membership is not a member: `MemberRepository` never returns it (`GET /users`, `/users/:userId` and its actions answer 404), so invitations with and without an account look the same.

Leaving (`POST /companies/:id/leave`, `CompanyService.leave()`):

- `@Can.Anyone()` with `X-Company-Id` equal to `:id` (`companyInPath()`, 403 `company_mismatch`); without an active membership the global guard answers 403 `not_a_member` (the service answers the same to the platform admin who is not a member).
- It locks the company, the membership (`CompanyRepository.lockMembership()`, `FOR UPDATE`), then the caller's roles, and refuses a `bound` membership (403 `company_bound`) and the last active Admin (409 `last_admin`).
- It deletes the membership, and its `membership_roles` with it (cascade); other companies' rows are untouched. `users.tokenVersion` is not bumped. Coming back needs a new invitation.
- Existing memberships were backfilled by `drizzle/*_backfill_bound_memberships`: a membership is bound when its account created no company (`companies.created_by`), is not a platform admin (those come from `admin:create`, never from an invitation), and has exactly one membership that is not `invited`. An `invited` row neither counts nor is bound; a `disabled` one counts, so an account whose only membership is disabled is bound to it.
- During the rollout the previous version keeps serving after the migration ran, and it does not know the column: an account its invitations create meanwhile gets `bound = false` (the column default), so it may leave that company.

Never insert memberships from another module: members join through `InvitationService.invite()`, which refuses roles of another company (400 `invalid_roles`).

## Granting permissions, roles and access

Anything that grants permissions, roles or members' access follows the rules of `src/modules/role/` and `src/modules/member/`:

- No escalation: nobody grants, changes or removes a permission they do not hold (403 `permission_escalation`). A role's current and new permissions must both be among `user.permissions`, and the `Admin` role moves only at the hands of one of its holders or the platform admin.
- Reuse `assertHolds()` (permissions set on or removed from something) and `assertMayAssign()` (roles given or taken, including the `Admin` rule) from `src/modules/role/utils/escalation.ts`, on the roles read with `RoleRepository.lockForGrant()` in the same transaction; never re-check permissions inline.
- Call `InvitationService.invite()` from a request with the caller as `grantor` (`AuthUser` fits `Grantor`): it then checks both the roles given and the ones the replaced pending invitation drops, so re-inviting leaves no escalation hole. Without `grantor` no escalation is checked: leave it out only where no caller's grant is involved.
- Anything that can remove an active Admin (its role, its membership) locks in this order inside one transaction: the company row (`RoleRepository.lockCompany()`; deleting an account locks all its companies, then its user row), then the membership (`MemberRepository.lockStatus()`, or `CompanyRepository.lockMembership()` when leaving), then the roles (`lockForGrant()`/`lockForUpdate()`), and checks `RoleRepository.otherActiveAdmins()` after locking (409 `last_admin`). Another order risks deadlocks with `MemberService`, `CompanyService.leave()`, `CompanyService.releaseAccount()` (deleting an account) and `InvitationService`.
- Deactivating a membership (`memberships.status = 'disabled'`) never bumps `users.tokenVersion`: that would sign the user out of every company. Access ends because `JwtAuth` checks the membership on every request with `X-Company-Id`.
- Members routes refuse to act on the caller (403 `self_action_forbidden`): their own account goes through `/auth/*`.

## Scoping a module by company

Almost every business table belongs to a company. To add one (say `invoices`):

1. The table has `companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' })`. A table that points at another company-owned row carries `company_id` in that foreign key too (a composite key to a `unique(id, company_id)`), as `membership_roles` does with `roles` and `memberships`: the database then refuses a row that mixes two companies.
2. Every repository method that reads or writes company-owned rows takes `companyId` as a required argument (never optional, never read from a request) and filters on it, writes and lookups by id included: `findById(companyId, id)`, not `findById(id)`. The exceptions are deliberate and few: `RoleRepository.memberCompanies(userId)` (the caller's own memberships), `InvitationRepository.findPending(tokenHash)` (the token tells which company), and the platform admin's cross-company listing.
3. Routes use company permissions (`COMPANY_PERMISSIONS`, `@RequirePermission('invoices.view')`), so the client sends `X-Company-Id` and the service passes `user.companyId` (never a body or query field) to the repository. When the path names a company too, compare it with `user.companyId` (as `PATCH /companies/:id` does, 403 `company_mismatch`).
4. Cover it in `test/isolation.e2e-spec.ts` (or a spec built the same way): two companies A and B, each with an Admin, a member with a custom role and data of its own. For every new route assert that A's users with `X-Company-Id` B get the same 403 `not_a_member` as for an unknown company, that A's ids in B's routes answer 404, and that row counts and B's rows are unchanged afterwards. New member or role routes go in its `users` and `roles` blocks. The shared `e2eHelpers()` (`test/support/e2e-helpers.ts`) gives `signUp`, `platformAdmin` and `rows`.

## First admin

The first admin is created by a script, never by a migration: `ADMIN_EMAIL=<email> [ADMIN_NAME=<name>] [ADMIN_USERNAME=<username>] bun run admin:create` (`scripts/admin-create.ts`, reads `DATABASE_URL`). Usage and failure cases are in [guide.md](guide.md#first-admin). Rules to keep:

- It creates a verified platform admin (`is_platform_admin`) and prints a generated password once.
- For an existing email it only sets `is_platform_admin`, and only if the address is verified: anyone may sign up with that email first.
- It needs the migrated `users.is_platform_admin` column, so it runs after `bun run db:migrate`.
- `ADMIN_*` are read only by the script, not declared in `env.validation.ts`.
