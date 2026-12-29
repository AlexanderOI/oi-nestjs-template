# Guide

Details for using, running and deploying this API. Start with the [README](../README.md); the rules for contributors and agents are in [AGENTS.md](../AGENTS.md), with the details in [architecture.md](architecture.md), [access-control.md](access-control.md) and [background-jobs.md](background-jobs.md). The OpenAPI document is [openapi.json](openapi.json).

## Contents

- [Companies, roles and members](#companies-roles-and-members): [`X-Company-Id`](#the-active-company-x-company-id), [endpoints](#endpoints), [pagination](#pagination), [your own profile](#your-own-profile), [changing your own email](#changing-your-own-email), [invitations](#invitations), [leaving a company](#leaving-a-company), [rules](#rules), [error codes](#error-codes), [environment](#environment), [audit log](#audit-log)
- [Signing in from a frontend](#signing-in-from-a-frontend): [the refresh cookie](#the-refresh-cookie), [Next.js with SSR](#nextjs-with-ssr), [clients without cookies](#clients-without-cookies), [domains](#domains)
- [Background jobs (BullMQ + Redis)](#background-jobs-bullmq--redis)
- [API docs (OpenAPI)](#api-docs-openapi)
- [Database (PostgreSQL + Drizzle)](#database-postgresql--drizzle)
- [First admin](#first-admin)
- [Compile and run the project](#compile-and-run-the-project)
- [Operations](#operations): [configuration](#configuration), [application logs](#application-logs), [health and shutdown](#health-and-shutdown), [workers and Redis](#workers-and-redis), [file storage (R2)](#file-storage-r2)
- [Deploy (Docker on a VPS)](#deploy-docker-on-a-vps): [prerequisites](#prerequisites), [`.env.production`](#envproduction), [deploying](#deploying), [first admin](#first-admin-1), [logs](#logs), [when the release step fails](#when-the-release-step-fails), [shutdown](#shutdown)

## Companies, roles and members

One account per person (one email, one password), member of any number of companies with different roles in each. Every company has a system `Admin` role that holds every company permission; it cannot be edited or deleted. The platform admin (see [First admin](#first-admin)) holds every permission in every active company, member or not. A company never sees another's data: `test/isolation.e2e-spec.ts` checks every route with two companies.

### The active company: `X-Company-Id`

Routes that need a company permission (below: every one with a permission in the `users.*`, `roles.*`, `company.*` or `audit.*` family) work in the company named by the `X-Company-Id` header, a single UUID. Without it they answer 400 `company_required`; with a value that is not a UUID, 400 `invalid_company_id`. The caller needs an active membership in an active company there: otherwise 403 `not_a_member` (the same answer for an unknown company, so a non-member learns nothing) or `company_inactive` (a member of a deactivated company). `GET /auth/me` with the header returns the caller's roles and permissions in that company; `POST /companies/:id/leave` needs it too, equal to `:id`. `/auth/*`, `GET /companies/mine`, `GET /companies/by-slug/:slug`, `POST /companies`, `POST /invitations/accept` and the platform admin's `companies.*` routes need no header.

### Endpoints

Companies:

| Route                                                                                                 | Needs                                                |                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /auth/sign-up`                                                                                  | public                                               | also creates the user's personal company, named after the username, with the user as its Admin. `SIGNUP_ENABLED=false` turns it off                                                                                                                                                                                                                                                                                             |
| `GET /companies/mine`                                                                                 | signed in, no header                                 | the caller's active memberships in active companies, with role names and `logoUrl`                                                                                                                                                                                                                                                                                                                                              |
| `GET /companies/by-slug/:slug`                                                                        | signed in, no header                                 | `{ id, slug, name, logoUrl, redirected }` of the company with that current or earlier slug (case and surrounding spaces ignored), for an active member of the active company (or the platform admin). `redirected: true` means the slug is an earlier one: redirect to `slug`. Any other company answers 404 exactly like a missing slug                                                                                        |
| `POST /companies` `{ name, slug?, adminEmail? }`                                                      | signed in, no header                                 | creates a company and makes the caller its Admin, up to `MAX_COMPANIES_PER_USER` created by them (default 10, the personal one included). A slug is 3-50 lowercase letters, digits and inner hyphens, derived from the name when absent (skipping slugs other companies have or had). Only the platform admin, who has no limit, may send `adminEmail`: that email is invited as the Admin and the platform admin does not join |
| `PATCH /companies/:id` `{ name?, slug? }`                                                             | `company.edit`, with `X-Company-Id` equal to `:id`   | renames it. Every slug a company had stays reserved for it: another company can never take it (409 `slug_taken`), `GET /companies/by-slug/:slug` still finds the company by it, and the company may go back to it                                                                                                                                                                                                               |
| `PUT /companies/:id/logo` (multipart, field `logo`), `DELETE /companies/:id/logo`                     | `company.edit`, with `X-Company-Id` equal to `:id`   | uploads or replaces the logo (JPEG, PNG or WebP detected from the bytes, up to 2 MiB; the previous file is deleted), or removes it. Both answer the company. Every company response carries `logoUrl`, its public URL, or `""` without logo                                                                                                                                                                                     |
| `GET /companies` ([paginated](#pagination), `sort`: `createdAt` or `name`, `q`), `GET /companies/:id` | `companies.view` (platform admin)                    | every company; `q` searches the name                                                                                                                                                                                                                                                                                                                                                                                            |
| `POST /companies/:id/leave`                                                                           | an active member, with `X-Company-Id` equal to `:id` | 204: the caller leaves the company (see [Leaving a company](#leaving-a-company))                                                                                                                                                                                                                                                                                                                                                |
| `POST /companies/:id/deactivate`, `/reactivate`                                                       | `companies.deactivate` (platform admin)              | members lose access at once (`company_inactive`), and get it back                                                                                                                                                                                                                                                                                                                                                               |
| `POST /invitations/accept`                                                                            | public, optional bearer token; 10 per minute         | accepts an invitation (see below)                                                                                                                                                                                                                                                                                                                                                                                               |

Roles and permissions (another company's role id is 404):

| Route                                               | Needs          |                                                                                                                          |
| --------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `GET /permissions`                                  | `roles.view`   | the company permission catalog grouped by module, with an English label each. Read-only: permissions are defined in code |
| `GET /roles`, `GET /roles/:id`                      | `roles.view`   | roles with their permissions and member count; the `Admin` role first                                                    |
| `POST /roles` `{ name, description?, permissions }` | `roles.create` | names are 1-50 characters, unique in the company ignoring case; a permission outside the catalog is 400                  |
| `PATCH /roles/:id`                                  | `roles.edit`   | `name`, `description`, `permissions` (replaces the set)                                                                  |
| `DELETE /roles/:id`                                 | `roles.delete` | its members lose it                                                                                                      |

Members (another company's user id is 404):

| Route                                                                                                                                                                                                      | Needs                               |                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /users` ([paginated](#pagination), `sort`: `createdAt` (of the membership: when it was created, by the invitation for an existing account), `name` or `email`, `q`, `status`: `active` or `disabled`) | `users.view`                        | active and disabled members, with roles and status; `q` searches name, email and username. Someone invited is not a member until they accept, account or not: they appear only in `GET /users/invitations`                                                                                                                                                                   |
| `GET /users/:userId`                                                                                                                                                                                       | `users.view`                        | one member; an invited account is 404, like a non-member (as are the routes below). Every member carries `bound`: true when accepting this company's invitation created the account, which then cannot leave the company                                                                                                                                                     |
| `GET /users/invitations` ([paginated](#pagination), `sort`: `createdAt` (sent) or `email`, `q`)                                                                                                            | `users.view`                        | pending (not accepted, not expired) invitations, `q` searching the email, to emails with or without an account, in the same shape: `invitationId`, `email`, `roles` (those still in the company), `expiresAt`, `invitedBy` (`{ id, name }`; an account deleted with `DELETE /auth/me` keeps its name, null only when its row is gone), `createdAt`                           |
| `DELETE /users/invitations/:invitationId`                                                                                                                                                                  | `users.create`                      | 204: cancels a pending invitation; its link answers `invalid_invitation` and an `invited` membership of its email is removed (an active or disabled one stays). The caller must be able to assign each of its roles still in the company (403 `permission_escalation`). Unknown, accepted, expired or another company's id: the same 404                                     |
| `POST /users/invitations/:invitationId/resend`                                                                                                                                                             | `users.create`                      | a new 72 h link for a pending invitation, expired ones included (resending is how an expired invitation gets a fresh link), with its roles still in the company; the previous link stops working. Same escalation rule as cancelling; unknown, accepted or another company's id: the same 404; 409 `already_member`/`member_disabled` when the email now belongs to a member |
| `POST /users` `{ email, roleIds }`                                                                                                                                                                         | `users.create`                      | invites the email with those roles. Nobody sets a password for someone else                                                                                                                                                                                                                                                                                                  |
| `PUT /users/:userId/roles` `{ roleIds }`                                                                                                                                                                   | `users.edit`                        | replaces the member's roles; takes effect on their next request                                                                                                                                                                                                                                                                                                              |
| `POST /users/:userId/deactivate`                                                                                                                                                                           | `users.delete`                      | turns the membership off in this company (see below)                                                                                                                                                                                                                                                                                                                         |
| `POST /users/:userId/reactivate`                                                                                                                                                                           | `users.edit`                        | turns it on again, with the roles it had                                                                                                                                                                                                                                                                                                                                     |
| `POST /users/:userId/password-reset`                                                                                                                                                                       | `users.edit`; 3 per hour per caller | emails the member the forgot-password link (1 h); the caller never sees it                                                                                                                                                                                                                                                                                                   |

Company admins change only what belongs to the company (roles and membership status): no route here edits a member's name, username, email or password. Each user does that for themselves with `/auth/me`, `/auth/change-password` and `/auth/change-email`.

Audit log (see [Audit log](#audit-log)):

| Route                                                                                                       | Needs        |                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /audit-logs` ([paginated](#pagination), `sort`: `createdAt`; filters `action`, `userId`, `from`, `to`) | `audit.view` | the company's records: `id`, `action`, `description`, `user` (`{ id, name }`; a deleted account keeps its name, null only when its row is gone), `entityId`, `before`, `after`, `createdAt`. `from` and `to` are ISO 8601 date-times with `Z` or an offset, `from` included and `to` excluded; `from` later than `to` is 400 |
| `GET /audit-logs/actions`                                                                                   | `audit.view` | `{ action, description }` of every action a company can see, to build the `action` filter                                                                                                                                                                                                                                    |

### Your own profile

| Route                                                                          | Needs                   |                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PATCH /auth/me` `{ name?, username? }`                                        | signed in, no header    | answers the profile as `GET /auth/me` does. Only the fields sent change: `name` 1-100 characters (trimmed), `username` with the sign-up rule (3-30 lowercase letters, digits or `_`, stored lowercased). An empty body or the current values change nothing. Another account's username is 409 `username_taken`; any other field (`email`, ...) is 400. Tokens keep working, and the personal company keeps its name                                               |
| `PUT /auth/me/avatar` (`multipart/form-data`, the image as the `avatar` field) | signed in, no header    | JPEG, PNG or WebP, detected from the bytes (a PNG named `.jpg` is stored as a PNG; anything else is 415 `unsupported_file_type`), up to 2 MiB (413 `file_too_large`); without the file 400 `file_required`. A refused upload stores nothing and keeps the current avatar. Answers the profile as `GET /auth/me` does, `avatar` being the image's public URL; the previous image is deleted once the new one is saved. Every upload gets a new URL, cached for good |
| `DELETE /auth/me/avatar`                                                       | signed in, no header    | removes the avatar and deletes its image; answers the profile with `avatar: ""` (also when there was none)                                                                                                                                                                                                                                                                                                                                                         |
| `DELETE /auth/me` `{ password }`                                               | signed in; 5 per minute | deletes your own account: 204 and the `refresh_token` cookie cleared. See [Deleting your account](#deleting-your-account)                                                                                                                                                                                                                                                                                                                                          |

`avatar` in every profile response (`GET`/`PATCH /auth/me`, sign-up, the routes above) is the image's public URL, or `""` without one: with R2 under `S3_PUBLIC_URL`, with the local driver under `http://localhost:PORT/public/`. The database keeps only the file's key.

### Deleting your account

`DELETE /auth/me` with the current `password` (a wrong one is 401 `invalid_password`; nothing changes) deletes the account in one transaction, or refuses and changes nothing:

- 403 `account_bound` when a company's invitation created the account (`bound: true` in `GET /users`), even if it is in other companies too: its Admin decides.
- 409 `last_admin` when it is the last active Admin of a company that has other active members: give the `Admin` role to someone else first.
- 403 `platform_admin` for the platform admin.

What a deletion does:

- The account stays as a record with its `name`, so whatever names it (companies it created, invitations it sent, the audit log) keeps showing it. Its email becomes `deleted+<id>@invalid` and its username `deleted-<id>`, so both are free to sign up again; its password is emptied (no input signs in), its avatar image is deleted and `verified` turns false.
- Every session ends: the token version is bumped and every refresh token revoked, so access tokens, refresh tokens and sign-in all answer 401 afterwards. Pending email links (verification, reset, email change) are deleted.
- Its memberships and their roles are deleted in every company, and so are the pending invitations to its email; the invitations it sent stay.
- A company where it was the only active member (its personal company, for instance) is deactivated, not deleted; one with other active members keeps working.

### Changing your own email

| Route                                                     | Needs                                              |                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /auth/change-email` `{ newEmail, currentPassword }` | signed in; 3 per hour                              | 202: emails `APP_URL/change-email?token=...` (24 h, single use, only its hash stored) to the new address; a new request replaces the pending one, and a password change or `sign-out-all` cancels it. A wrong password is 403 `invalid_current_password`, the current email 400 `same_email`. An address of another account gets the same 202 and no email, so the route reveals no account. 500 when the email cannot be queued: retry |
| `POST /auth/change-email/confirm` `{ token }`             | signed in as the account that asked; 10 per minute | sets the email and marks it verified, emails a notice without any link to the old address, and ends every session (token version bumped, refresh tokens revoked) except this request's, which gets the returned token pair                                                                                                                                                                                                              |

The link alone grants nothing: the page at `APP_URL/change-email` posts the token with the signed-in user's access token, so another account, or someone who only reads the new inbox, gets 400 `invalid_email_change`. An address registered since the request is 409 `email_taken` and changes nothing (the link keeps working until it expires). A notice that cannot be queued is only logged: the change stands. Pending invitations to the new email are not accepted by the change; they still go through `POST /invitations/accept`.

### Invitations

`POST /users` (and `adminEmail` on `POST /companies`) emails a link `APP_URL/accept-invitation?token=...`, valid 72 h and usable once. Only a hash of the token is stored. Inviting the same email to the same company again replaces the pending invitation: the previous link stops working. Whether or not the email has an account, the invitation is managed only under `/users/invitations` (list, resend, cancel) and the invitee is not in `GET /users` until they accept, so the routes do not tell who has an account. An invited account that changes its email (`/auth/change-email`) stops being invited by those companies; the invitations stay pending to the address they were sent to. If the email cannot be queued the request answers 500 and the invitation is kept: retry.

The client posts the token to `POST /invitations/accept`:

- New email: it also sends `password` (and optionally `username`, otherwise derived from the email). It gets a verified account, the membership with the invitation's roles, and a token pair (the refresh token in the cookie, see [The refresh cookie](#the-refresh-cookie)). No personal company is created.
- Existing account: it must be signed in as the invited email (bearer token); it only gets its membership activated, with the invitation's roles.
- An unknown, used, expired or replaced link, or one of a deactivated company, is the same 400 `invalid_invitation`. A link only ever joins the company that sent it.

### Leaving a company

`POST /companies/:id/leave` (no permission needed, `X-Company-Id` equal to `:id`, else 403 `company_mismatch`) deletes the caller's membership and its roles. Their account, sessions and other companies keep working (tokens are not revoked); requests with that company's `X-Company-Id` answer 403 `not_a_member` at once. Coming back needs a new invitation. The last company may be left too: `GET /companies/mine` then answers `[]`.

- An account created by accepting a company's invitation belongs to it (`bound: true` in `GET /users`) and cannot leave it: 403 `company_bound`. Signing up, `admin:create` and inviting an existing account never bind. Members of before this rule count as bound when they created no company, are not the platform admin and belong to exactly one (see [access-control.md](access-control.md#invitations-and-memberships)).
- The last active Admin cannot leave (409 `last_admin`): give the `Admin` role to someone else first.

### Rules

- No escalation: nobody grants, changes or removes a permission they do not hold. Creating or editing a role, the caller must hold every permission it has now and every permission it will have; deleting one, every permission it has. Giving or taking a role from a member, or inviting with it, the caller must hold all its permissions; re-inviting an email also checks the roles the new invitation drops. The `Admin` role is given or taken only by one of its holders or the platform admin. Deactivating, reactivating or resetting the password of a member needs the same: the caller must be able to assign every role the member holds, so a manager cannot lock out an Admin. Admins and the platform admin hold everything, so this never stops them. Refusals are 403 `permission_escalation`.
- Never without an Admin: the last active holder of the `Admin` role cannot lose it or be deactivated (409 `last_admin`). The `Admin` role itself cannot be deleted.
- Not on yourself: the members routes refuse to change the caller's own roles, status or password (403 `self_action_forbidden`); use `/auth/me` and `/auth/change-password`.
- Deactivation is per company: the member answers 403 `not_a_member` on their next request with that company's `X-Company-Id`, but their account, their sessions and their other companies keep working (tokens are not revoked). Roles and history stay; `reactivate` undoes it. A deactivated member cannot be re-invited: reactivate them instead.

### Error codes

Every error has the same body (`statusCode`, `error`, `message`, and for these a stable `code` to branch on):

A body or query field the route does not declare is a 400 too (`message: ["property <name> should not exist"]`), never silently dropped: clients must not add extra fields or query parameters (cache busters included).

| Code                        | Status | Meaning                                                                                                                                                                                                                                                                                    |
| --------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `company_required`          | 400    | the route needs `X-Company-Id`                                                                                                                                                                                                                                                             |
| `invalid_company_id`        | 400    | `X-Company-Id` is not a single UUID                                                                                                                                                                                                                                                        |
| `not_a_member`              | 403    | no active membership in that company, or no such company                                                                                                                                                                                                                                   |
| `company_inactive`          | 403    | the company is deactivated                                                                                                                                                                                                                                                                 |
| `signup_disabled`           | 403    | `SIGNUP_ENABLED=false`                                                                                                                                                                                                                                                                     |
| `company_limit_reached`     | 403    | the caller created `MAX_COMPANIES_PER_USER` companies already                                                                                                                                                                                                                              |
| `platform_admin_required`   | 403    | `adminEmail` sent by someone who is not the platform admin                                                                                                                                                                                                                                 |
| `slug_taken`                | 409    | the company slug is taken, now or before, by another company                                                                                                                                                                                                                               |
| `company_mismatch`          | 403    | `PATCH /companies/:id`, `/companies/:id/logo` or `POST /companies/:id/leave` with `X-Company-Id` of another company                                                                                                                                                                        |
| `company_bound`             | 403    | leaving the company whose invitation created the account                                                                                                                                                                                                                                   |
| `account_bound`             | 403    | `DELETE /auth/me` on an account a company's invitation created                                                                                                                                                                                                                             |
| `platform_admin`            | 403    | `DELETE /auth/me` by the platform admin                                                                                                                                                                                                                                                    |
| `invalid_password`          | 401    | `DELETE /auth/me` with a wrong password                                                                                                                                                                                                                                                    |
| `invalid_invitation`        | 400    | unknown, used, expired, replaced or cancelled invitation, or of a deactivated company                                                                                                                                                                                                      |
| `password_required`         | 400    | accepting for a new email without `password`                                                                                                                                                                                                                                               |
| `sign_in_required`          | 401    | the invited email has an account: sign in as it first                                                                                                                                                                                                                                      |
| `invitation_email_mismatch` | 403    | signed in as another email than the invited one                                                                                                                                                                                                                                            |
| `username_taken`            | 409    | the `username` chosen when accepting, or sent to `PATCH /auth/me`, is taken                                                                                                                                                                                                                |
| `already_member`            | 409    | inviting (or resending to) an email that is already an active member                                                                                                                                                                                                                       |
| `member_disabled`           | 409    | inviting (or resending to) a deactivated member: reactivate them instead                                                                                                                                                                                                                   |
| `invalid_roles`             | 400    | a role id that is not of the company                                                                                                                                                                                                                                                       |
| `pagination_conflict`       | 400    | a list request with both `page` and `after` (see [Pagination](#pagination))                                                                                                                                                                                                                |
| `invalid_cursor`            | 400    | a list request whose `after` is not an item of that list: unknown, removed, or of another company (see [Pagination](#pagination))                                                                                                                                                          |
| `role_name_taken`           | 409    | a role with that name (ignoring case) exists in the company                                                                                                                                                                                                                                |
| `system_role_readonly`      | 403    | editing or deleting the `Admin` role                                                                                                                                                                                                                                                       |
| `permission_escalation`     | 403    | granting, changing or removing what the caller does not hold (see Rules)                                                                                                                                                                                                                   |
| `self_action_forbidden`     | 403    | a members route acting on the caller                                                                                                                                                                                                                                                       |
| `last_admin`                | 409    | it would leave the company without an active Admin (deleting your account: of a company with other active members)                                                                                                                                                                         |
| `invalid_current_password`  | 403    | `change-password` or `change-email` with a wrong current password                                                                                                                                                                                                                          |
| `same_email`                | 400    | `change-email` to the current email                                                                                                                                                                                                                                                        |
| `invalid_email_change`      | 400    | unknown, used, expired or replaced email change link, or one of another account                                                                                                                                                                                                            |
| `email_taken`               | 409    | confirming an email change to an address registered since the request                                                                                                                                                                                                                      |
| `file_required`             | 400    | an upload route called without the file in its multipart field                                                                                                                                                                                                                             |
| `file_too_large`            | 413    | the uploaded file is over the route's limit; nothing is stored                                                                                                                                                                                                                             |
| `unsupported_file_type`     | 415    | the uploaded file's bytes are not one of the route's types (the name and declared type are ignored); nothing is stored                                                                                                                                                                     |
| `missing_refresh_token`     | 401    | `POST /auth/refresh` or `/auth/sign-out` with neither the `refresh_token` cookie nor `refreshToken`                                                                                                                                                                                        |
| `origin_not_allowed`        | 403    | an `Origin` outside `CORS_ORIGINS` on `POST /auth/refresh` or `/auth/sign-out` with the `refresh_token` cookie, or on a route that would set it (`sign-in`, `refresh`, `change-password`, `change-email/confirm`, `/invitations/accept`) without `X-Auth-Transport: body`; nothing changes |

### Environment

`SIGNUP_ENABLED` (default `true`), `MAX_COMPANIES_PER_USER` (default `10`), `APP_URL` (base of the invitation and email links).

### Pagination

`GET /companies`, `GET /users`, `GET /users/invitations` and `GET /audit-logs` page and sort the same way, newest first by default; all but the audit log also search with `q`:

- `limit`: 1 to 100, default 20.
- `sort`: a field the list offers, ascending (`sort=name`), or descending with a leading `-` (`sort=-name`). Default `-createdAt`, newest first; every list sorts by `createdAt`, and names and emails sort ignoring case. Ties go by id, in the same direction. Any other value is 400.
- `q`: optional search, trimmed, up to 100 characters: the items whose searched fields contain it, ignoring case (`%` and `_` match themselves). Each list says what it searches.
- `after`: the `nextCursor` of the previous page, sent with the same `sort`, `q` and filters. Pages never repeat or skip items, even when others are created or removed meanwhile; renaming an item can move it across pages when sorting by `name` or `email`. An `after` that is not an item of the list (unknown, removed, or of another company) is 400 `invalid_cursor`.
- `page`: jumps to that page (1-based), in the same order. Items created or removed meanwhile can shift between pages.

Send `after` or `page`, not both (400 `pagination_conflict`); with neither, the first page. The response is `{ items, nextCursor, total }`: `nextCursor` is the id of the page's last item (a user id in `GET /users`), null on the last page, and `total` counts every item of the list, `q` and filters applied.

### Audit log

Each record says who performed an action, which one, on what (`entityId`), when, and the data before and after. `before` is null when something was created, `after` when it was deleted. The user's name is the current one, also after they left the company or deleted their account. The `Admin` role holds `audit.view`; other roles need it granted.

Recorded, once the change is saved:

- In a company, visible to it: creating, updating, deactivating, reactivating and leaving it, and changing or removing its logo; inviting, resending, cancelling and accepting an invitation; changing a member's roles, deactivating, reactivating and resetting the password of a member; creating, updating and deleting a role.
- On your own account, visible to no company (no route reads them): updating the profile, changing or removing the avatar, changing the password or the email, deleting the account.

Not recorded: reads, the effects an account deletion has on its companies (memberships removed, a company deactivated), sign-up, signing in or out, verifying an email, setting a new password through the forgot-password link, refused requests, and actions that change nothing (deactivating an already disabled member). A request that fails after saving its change is recorded: an invitation whose email could not be queued answers 500 but exists, so it has its record. Passwords, hashes and tokens are never stored: a password change or reset has neither `before` nor `after`.

Records are kept forever: no route updates or deletes one, and nothing expires them. The one change is when an account is deleted: every email address it has had becomes null in the records of its email changes and of the invitations it accepted or was sent, in any company, and the rest of each record stays. Earlier addresses are known from the records of its email changes: if one of those was lost, or an old invitation to an earlier address is resent or cancelled after the deletion, that address can remain. They are saved after the response, so that auditing never fails or delays a request: a record that cannot be saved is only logged, and a crash can lose the records in flight (a normal shutdown waits for them, up to 5 seconds).

## Signing in from a frontend

The API serves any client: a browser app (Next.js with SSR first, then TanStack Query), a mobile app or a CLI. The access token (15 minutes) always comes in the body and goes in `Authorization: Bearer <accessToken>`; keep it in memory, never in `localStorage`. The refresh token (30 days, single use) lives in a cookie for browsers and in the body for everyone else.

### The refresh cookie

`POST /auth/sign-in`, `/auth/refresh`, `/auth/change-password`, `/auth/change-email/confirm` and `/invitations/accept` (which also returns `companyId`) answer `{ accessToken, expiresIn }` and set the `refresh_token` cookie: `HttpOnly` (scripts cannot read it), `Secure` (`REFRESH_COOKIE_SECURE`), `SameSite` from `REFRESH_COOKIE_SAME_SITE` (default `Lax`), `Path=/auth` (sent only to `/auth/*`), `Max-Age` 30 days. `POST /auth/sign-up` issues no tokens, so it sets no cookie: sign in after it.

| Route                     | Reads                                        | Cookie afterwards                                                                       |
| ------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------- |
| `POST /auth/refresh`      | the cookie, or without it `{ refreshToken }` | rotated; cleared (`Max-Age=0`) when the token is invalid, expired or already used (401) |
| `POST /auth/sign-out`     | the cookie, or without it `{ refreshToken }` | cleared                                                                                 |
| `POST /auth/sign-out-all` | the bearer token                             | cleared                                                                                 |

With neither cookie nor `refreshToken`, both answer 401 `missing_refresh_token`. A browser sends the cookie on requests from any site, so when the token comes from the cookie and the request has an `Origin` header outside `CORS_ORIGINS`, they answer 403 `origin_not_allowed` and change nothing. The same rule applies when the cookie would be set: sign-in, refresh, change-password, change-email/confirm and `/invitations/accept` from such an `Origin` answer 403 `origin_not_allowed` before doing anything, so another site cannot sign the browser into its own account. A request without `Origin` (a server, Next.js SSR) is accepted: list in `CORS_ORIGINS` every origin of your frontend, including one served from the API's own host.

The API reads only JSON bodies (`Content-Type: application/json`), besides the multipart upload routes: a form-encoded body (`application/x-www-form-urlencoded`) is never parsed, so a route sees no fields (sign-in, for example, answers 400 with its validation messages).

From the browser, every call to `/auth/*` goes with `credentials: 'include'` (`fetch`) or `withCredentials: true` (axios), or the browser neither stores nor sends the cookie; CORS already allows credentials for `CORS_ORIGINS`. When a call answers 401, call `POST /auth/refresh` once (no body) and retry with the new access token; if refresh answers 401 too, the session is over: sign in again. Two tabs refreshing at once spend the same token, which counts as a reuse and ends the session: let one request refresh and the others wait for it.

### Next.js with SSR

A server component or route handler has no browser cookies of its own: it forwards the `refresh_token` cookie of the incoming request to `POST /auth/refresh` (`headers: { cookie: 'refresh_token=...' }`), uses the returned access token for the first load, and copies the response's `Set-Cookie` back to the browser, or the rotated token is lost and the next refresh counts as a reuse. The browser's cookie reaches the Next.js server only when both share a domain (see [Domains](#domains)). After the first load, TanStack Query calls the API from the browser as above.

### Clients without cookies

A mobile app, a CLI or a server that keeps its own tokens sends `X-Auth-Transport: body` to sign-in, refresh, change-password, change-email/confirm and `/invitations/accept`: they then return `{ accessToken, expiresIn, refreshToken }` and set no cookie. It sends `{ refreshToken }` to `/auth/refresh` and `/auth/sign-out` (with or without the header). The `Origin` check does not apply to these requests while they send no cookie: they neither use nor set it. A request that sends the `refresh_token` cookie always gets the new token in the cookie, header or not, so page scripts never see a token that was httpOnly; when both the cookie and `refreshToken` come, the cookie is used.

### Domains

| Front and API                                       | Settings                                                                                                                                                                 |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `app.example.com` and `api.example.com` (same site) | `REFRESH_COOKIE_DOMAIN=.example.com` so the Next.js server on `app.` receives the cookie; `SameSite=lax` (default)                                                       |
| the same host                                       | nothing; the frontend's origin still goes in `CORS_ORIGINS`                                                                                                              |
| different sites (`app.com` and `api.net`)           | `REFRESH_COOKIE_SAME_SITE=none` with `REFRESH_COOKIE_SECURE=true` (the app refuses to start otherwise). Browsers that block third-party cookies drop it: prefer one site |
| local development over `http://localhost`           | `REFRESH_COOKIE_SECURE` is `false` outside `NODE_ENV=production` by default                                                                                              |

## Background jobs (BullMQ + Redis)

Queues use Redis at `REDIS_URL` (`redis://localhost:6379` by default; `bun run db:up` starts it). Auth emails are sent from the `mail` queue with retries. Workers run in the API process while `QUEUE_WORKERS=true` (default); set it to `false` for API-only instances and run worker instances with it `true`. `/ready` checks Redis too. The e2e tests need no Redis: queues are in-memory fakes; `bun run test:smoke` checks the queues against the real Redis. In production Redis must require a password (in `REDIS_URL`, `rediss://` for TLS) and not be publicly reachable: mail jobs hold links with live tokens. See [background-jobs.md](background-jobs.md) to add a queue or an email, and [Operations](#workers-and-redis) to run workers.

## API docs (OpenAPI)

- `/docs`: Swagger UI; `/docs-json`: the OpenAPI document. Served everywhere except `NODE_ENV=production`, where `SWAGGER_ENABLED=true` turns them on.
- `docs/openapi.json`: the same document, committed, for clients and reviews. It is generated, never edited by hand.

Regenerate it after changing a route, a DTO or a response, and commit it with the change:

```bash
# builds (nest build, so the Swagger plugin adds the DTO schemas), then writes docs/openapi.json
$ bun run openapi:export

# exits 1 when docs/openapi.json is out of date, 0 when it is current; writes nothing
$ bun run openapi:check   # or: bun run openapi:export -- --check
```

The export needs no PostgreSQL, Redis, SMTP or `.env`: it builds the app's module graph without starting any provider, and uses placeholders for the required variables that are not set. The script never reads `.env`, but `bun run` loads it into the environment by default: `bun --no-env-file run openapi:export` keeps it out. `/docs-json` and the export use the same builder (`createOpenApiDocument()` in `src/platform/openapi/openapi.ts`). `bun run test:e2e` fails when `docs/openapi.json` no longer lists the same routes, tags, summaries, status codes and bearer auth as the app.

## Database (PostgreSQL + Drizzle)

The connection string is read from `DATABASE_URL` (see `.env.example`). Each module keeps its tables in `src/modules/<feature>/<feature>.schema.ts`; `src/schema.ts` re-exports them all. Migrations live in `drizzle/`.

```bash
# start local PostgreSQL and Redis (docker-compose.yml)
$ bun run db:up

# apply pending migrations
$ bun run db:migrate

# after changing the schema: generate a migration, review the SQL, commit it
$ bun run db:generate --name=<what_changed>

# seed data every environment needs: an empty migration you write by hand
$ bun run db:generate --custom --name=seed_<what>

# browse the data
$ bun run db:studio
```

In production, run `bun run db:migrate` as a release step before the new version starts; the app never migrates at boot. The Docker deploy does it for you (see [Deploy](#deploy-docker-on-a-vps)).

Inject the database in any provider with `@InjectDrizzle() private readonly db: Database` (`Database` from `src/database.ts`).

## First admin

After the migrations, create the first admin, a platform admin (`users.is_platform_admin`), who holds every platform permission and, in any active company (`X-Company-Id`), every company permission:

```bash
$ bun run db:migrate
$ ADMIN_EMAIL=ana@example.com ADMIN_NAME=Ana bun run admin:create
```

- `ADMIN_EMAIL` (required): the admin's email.
- `ADMIN_NAME` (optional, default `Admin`).
- `ADMIN_USERNAME` (optional, default the part of the email before `@`). It follows the sign-up rule (3-30 characters: lowercase letters, numbers or `_`), so an email like `ana.lopez@...` needs `ADMIN_USERNAME=ana_lopez`.

It connects with `DATABASE_URL`, creates a verified platform admin, and prints a generated password once: sign in and change it with `POST /auth/change-password`. Running it again for the same email prints no password and changes nothing but making sure the user is a platform admin. An existing account is promoted only if its email is verified: anyone may sign up with that email before the script runs. It exits 1 without a valid `ADMIN_EMAIL`, when the account exists but is not verified, when the username is taken, or when the database is not migrated (run `bun run db:migrate` first).

## Compile and run the project

```bash
# development
$ bun run start

# watch mode
$ bun run start:dev

# production mode
$ bun run start:prod
```

## Operations

### Configuration

Every env var is declared and validated in `src/platform/config/env.validation.ts`; the app refuses to start with an invalid one. Browser origins allowed by CORS are listed in `CORS_ORIGINS` (comma separated), each a bare origin as the browser sends it: `https://app.example.com` or `http://localhost:5173`, no path, no trailing slash (the app refuses to start otherwise). App-wide HTTP setup (helmet, CORS, cookie parsing, trust proxy, docs, shutdown hooks) is in `src/configure-app.ts`.

### Application logs

In production (`NODE_ENV=production`) the app writes JSON lines with `log`, `warn`, `error`, `fatal`; elsewhere readable text that also keeps `debug` and `verbose` (`createLogger()`, `src/platform/logger/logger.ts`). Both mask `password`, `authorization`, `refreshToken`, `token`, `cookie` and `set-cookie` in logged objects, never in string messages.

### Health and shutdown

- `GET /health` is liveness and checks nothing else. `GET /ready` pings the database and Redis, each with a 3 s timeout (`DATABASE_PING_TIMEOUT_MS` and `REDIS_PING_TIMEOUT_MS` in `src/platform/health/health.constants.ts`); a failure is logged and its reason goes in the 503 body.
- On SIGTERM the queue workers first finish their running jobs and stop; then `/health` and `/ready` switch to 503 `{ "status": "shutting_down" }` and the app waits `SHUTDOWN_DELAY_MS` (default 0) before closing the HTTP server, the queues, Redis and the database, so the load balancer stops routing traffic first (jobs added meanwhile wait in Redis for another worker).
- In production behind a load balancer, set `SHUTDOWN_DELAY_MS` above its health-check interval (e.g. `15000`), and the orchestrator's kill grace period above it plus the longest job. The Docker deploy's values are in [Shutdown](#shutdown).

### Workers and Redis

- Workers run in the API process while `QUEUE_WORKERS=true` (default). Set it to `false` for API-only instances and run worker instances from the same image with it `true`: both need `REDIS_URL`.
- Every registered queue (and worker) connects to Redis when the app boots and keeps reconnecting while it is down; the app still starts and `/ready` reports it. With Redis down, a worker also makes shutdown slower (its close waits on its connections): leave room for that in the kill grace period.
- Redis in production must use `maxmemory-policy noeviction`, require authentication (a password in `REDIS_URL`, `rediss://` for TLS) and never be publicly reachable: mail jobs carry verification and reset links with live tokens, kept until the job is removed (24 h after it completes or fails). `docker-compose.yml` binds Redis and PostgreSQL to `127.0.0.1` for the same reason.

### File storage (R2)

Uploaded files live on two disks (`src/platform/storage/`, see [architecture.md](architecture.md#files)): `public` (avatars, logos: permanent public URLs) and `private` (documents: only signed URLs that expire). `STORAGE_DRIVER` picks where:

| Variable                                     |                                                                                                                                      |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `STORAGE_DRIVER`                             | `local` (default; development and tests) or `s3` (Cloudflare R2 or another S3-compatible store), required with `NODE_ENV=production` |
| `STORAGE_ROOT`                               | `local` only: the folder that holds `public/` and `private/`, default `./storage` (git-ignored)                                      |
| `STORAGE_SIGNING_KEY`                        | `local` only, required there: at least 32 characters (`openssl rand -base64 32`); signs the private files' URLs                      |
| `S3_ENDPOINT`                                | `s3`: `https://<account id>.r2.cloudflarestorage.com`                                                                                |
| `S3_REGION`                                  | `s3`: default `auto` (what R2 expects)                                                                                               |
| `S3_PUBLIC_BUCKET`, `S3_PRIVATE_BUCKET`      | `s3`: the two buckets                                                                                                                |
| `S3_PUBLIC_URL`                              | `s3`: the public bucket's public domain or CDN, e.g. `https://files.example.com`; `url()` builds the public URLs under it            |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | `s3`: the R2 API token's access key id and secret                                                                                    |

With `s3` the app refuses to start unless every `S3_*` and `AWS_*` variable is set; with `local` it needs `STORAGE_SIGNING_KEY`. With `NODE_ENV=production` it also refuses `local`: the container's files are lost on every deploy.

With `local` the app serves the files itself at `http://localhost:PORT`: `GET /public/<key>` (public disk) and `GET /files?key=...&signature=...` (private disk, signed URLs). Both routes answer 404 with `s3`: the CDN serves the public bucket and R2 verifies its own signed URLs. Files on a container's disk are lost on every deploy and not shared between instances: never use `local` in production.

Setting up R2:

1. Create two buckets in the Cloudflare dashboard (R2), e.g. `app-public` and `app-private`. Keep them apart: nothing in the private one becomes public by mistake.
2. Give the public bucket a public domain (Settings → Custom Domains, e.g. `files.example.com`; the `r2.dev` subdomain is for testing only) and set it as `S3_PUBLIC_URL`. Leave the private bucket without public access.
3. Create an API token (R2 → Manage API tokens) with **Object Read & Write** on those two buckets only; its access key id and secret go in `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`, the account's S3 endpoint in `S3_ENDPOINT`.
4. Add a lifecycle rule to both buckets that aborts incomplete multipart uploads after 1 day.

## Deploy (Docker on a VPS)

`deploy/compose.yml` runs everything on one server, built there from the repository (no registry):

- `caddy`: publishes ports 80 and 443, gets and renews the Let's Encrypt certificate for `DOMAIN` (`deploy/Caddyfile`) and proxies to the app.
- `release`: one-shot, runs `scripts/release.sh` (`bun run release`): `bun run db:migrate`, then `bun run admin:create` when `ADMIN_EMAIL` is set.
- `app`: `node dist/main.js` on Node 24, production dependencies only, non-root, with a `HEALTHCHECK` on `GET /health`. It starts only after `release` exits 0.
- `postgres` and `redis` (with a password, `appendonly`, `noeviction`): volumes, no published ports.

The `Dockerfile` builds both images: `--target release` (bun, every dependency, `drizzle/`, `scripts/`, `src/`) and `--target app`.

### Prerequisites

- Docker Engine with the Compose plugin on the VPS, and ports 80 and 443 open.
- A DNS A record (and AAAA for IPv6) pointing `DOMAIN` to the VPS, before the first deploy: Let's Encrypt checks it.

### `.env.production`

Create it on the VPS in the repository root (not in `deploy/`). It is git-ignored: never commit it.

| Variable                                                                                                                                   |                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `DOMAIN`                                                                                                                                   | required: the domain Caddy serves, e.g. `api.example.com`                                                                               |
| `POSTGRES_PASSWORD`                                                                                                                        | required: `openssl rand -hex 32` (it goes into a URL: letters and digits only)                                                          |
| `REDIS_PASSWORD`                                                                                                                           | required: `openssl rand -hex 32` (same)                                                                                                 |
| `JWT_SECRET`                                                                                                                               | required: at least 32 characters, `openssl rand -base64 32`                                                                             |
| `APP_URL`                                                                                                                                  | required: the URL the email links point to, e.g. `https://app.example.com`                                                              |
| `MAIL_FROM`, `SMTP_URL`                                                                                                                    | the sender, and `smtp://` / `smtps://` URL; without `SMTP_URL` emails are only logged                                                   |
| `CORS_ORIGINS`                                                                                                                             | browser origins allowed, comma separated (empty disables CORS); also the only origins that may use the `refresh_token` cookie           |
| `REFRESH_COOKIE_SAME_SITE`, `REFRESH_COOKIE_DOMAIN`, `REFRESH_COOKIE_SECURE`                                                               | optional: `lax`, unset (only the API host) and `true` in production; see [Domains](#domains)                                            |
| `REQUIRE_EMAIL_VERIFICATION`, `THROTTLE_LIMIT`, `QUEUE_WORKERS`, `SWAGGER_ENABLED`                                                         | optional, see `src/platform/config/env.validation.ts`                                                                                   |
| `SIGNUP_ENABLED`, `MAX_COMPANIES_PER_USER`                                                                                                 | optional: `true` (`false` turns public sign-up off) and `10` (companies a user may create, the personal one included)                   |
| `SHUTDOWN_DELAY_MS`, `STOP_GRACE_PERIOD`                                                                                                   | optional: `0` and `60s` (see below)                                                                                                     |
| `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_USERNAME`                                                                                              | optional: the first admin (see [First admin](#first-admin))                                                                             |
| `STORAGE_DRIVER=s3`, `S3_ENDPOINT`, `S3_PUBLIC_BUCKET`, `S3_PRIVATE_BUCKET`, `S3_PUBLIC_URL`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | required: Cloudflare R2 (see [File storage (R2)](#file-storage-r2)). Without `STORAGE_DRIVER=s3` the app refuses to start in production |

The compose file sets `NODE_ENV=production`, `PORT=3000`, `TRUST_PROXY=1` (one proxy: Caddy) and builds `DATABASE_URL` and `REDIS_URL` for the internal hostnames from the two passwords: don't set them in the file.

> **Upgrading a deployment made before file storage existed:** add the storage variables above to `.env.production` **before** deploying. If the server's copy of `scripts/deploy.sh` predates the environment check (`grep check-env scripts/deploy.sh` finds nothing), run `git pull --ff-only` first: the script pulls its own update too late to use it in that same run. Without the variables the deploy then stops at that check (`NODE_ENV=production needs STORAGE_DRIVER=s3`, or the validation error for a missing `S3_*` variable) and the old app keeps serving. Running Compose by hand skips that check: the new app would replace the old one and keep restarting.

### Deploying

The deploy command, the same for the first deploy and every later one, run from the repository root on the VPS:

```bash
# first deploy
$ git clone <repo> app && cd app
$ nano .env.production
$ sh scripts/deploy.sh

# every later deploy
$ sh scripts/deploy.sh
```

`scripts/deploy.sh` (also `bun run deploy`):

1. Stops if `.env.production` doesn't exist (`ENV_FILE=<path>` uses another file).
2. `git pull --ff-only` (skipped with `DEPLOY_SKIP_PULL=1`).
3. Builds both images.
4. Checks the environment variables with the new image (`docker compose ... run --rm --no-deps app node dist/check-env.js`, the same validation the app runs at startup, plus building the S3 disks and the mail transport). If one is missing or invalid, it says what is wrong without printing values, migrates nothing, leaves the running version untouched and exits 1. It doesn't connect to anything: a wrong but well-formed credential passes.
5. Runs the release step on its own (`docker compose ... run --rm release`), while the current app keeps serving. If it fails, the script stops there, says the running version was left untouched, and exits 1.
6. `docker compose ... up -d`: replaces the app (and anything else whose image or configuration changed). The release step runs once more first (see below); it is idempotent, so it migrates nothing new.
7. Prints `docker compose ... ps`.

The new migrations are applied while the previous version is still serving: keep them compatible with it (add columns and tables first, drop what the old code uses in a later deploy).

Background, if you run Compose by hand (from the repository root): `--env-file .env.production` is required, because Compose reads the passwords and `DOMAIN` for the `${...}` in `deploy/compose.yml` from it, and stops with `required variable ... is missing a value` without it (`env_file:` in the services only passes the file into the containers; it resolves against `deploy/`, so it defaults to `../.env.production`, and an `APP_ENV_FILE` override must be absolute). A plain `docker compose -f deploy/compose.yml --env-file .env.production up -d --build` also runs the release step before the app: when the image or configuration changed Compose recreates the `release` container, otherwise it starts the exited one again, and `app` has `depends_on: release: condition: service_completed_successfully`. But Compose stops the running app container before it runs the release step (it recreates containers before starting them), so if the release fails the site answers 502 until a deploy succeeds. That's why `scripts/deploy.sh` runs the release step first. Never pass `--no-deps` to `up` or name only `app`: that skips the release step.

### First admin

Without `ADMIN_EMAIL` the release step migrates, logs `WARNING: ADMIN_EMAIL is not set: skipping admin:create` and the deploy goes on. To create the admin, add `ADMIN_EMAIL` (and `ADMIN_USERNAME` if the part before `@` isn't a valid username) to `.env.production` and run `sh scripts/deploy.sh` again.

The generated password is printed once, in the terminal output of `scripts/deploy.sh`, by step 5 of the deploy that creates the admin: copy it then. `docker compose ... logs release` does not have it: it holds the run from step 6, which only says the admin already exists. Change it with `POST /auth/change-password`. You may leave `ADMIN_EMAIL` set: later runs change nothing.

### Logs

```bash
$ docker compose -f deploy/compose.yml --env-file .env.production ps
$ docker compose -f deploy/compose.yml --env-file .env.production logs -f app
$ docker compose -f deploy/compose.yml --env-file .env.production logs release caddy
```

### When the release step fails

A failed migration or `admin:create` (invalid `ADMIN_EMAIL`, unverified existing account, username taken) exits 1. `scripts/deploy.sh` stops at step 5 with `ERROR: the release step failed: the running version was left untouched` and exits 1: the previous app keeps running and serving, and the new version is never started. The error is in the script's output (the `run --rm` container is removed). Fix the cause (`.env.production`, or a new migration: never edit a committed one) and run `sh scripts/deploy.sh` again. Migrations already applied stay applied.

### Shutdown

On `docker compose stop` or a redeploy the app gets SIGTERM: workers finish their running job, then the server closes after `SHUTDOWN_DELAY_MS` (0: Caddy proxies to a single app without health checks, so there is nothing to drain). Docker kills it after `stop_grace_period` (`STOP_GRACE_PERIOD`, 60 s): keep it above `SHUTDOWN_DELAY_MS` plus the longest job. Behind a load balancer that health-checks `/health`, set `SHUTDOWN_DELAY_MS` above its interval and raise the grace period with it.

See the NestJS [deployment documentation](https://docs.nestjs.com/deployment) for more.
