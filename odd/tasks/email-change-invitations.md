# Feature: email-change-invitations

Two follow-ups of users-roles-crud: the user changes their own email (verified by a link to the new address), and company admins list and cancel pending invitations, including ones to emails without an account.
Status: in progress. Work on `main`, one commit per task (keep each under ~1500 changed lines so the Gentle AI review fits), no push. Gentle AI review after each task commit.

## Specs

- S1 Request: "el punto 4 y 5 quiero que lo implementes" — point 4 "Cambio de email por el propio usuario, con verificación del email nuevo"; point 5 "Listar y cancelar invitaciones pendientes a emails que todavía no tienen cuenta. Hoy no aparecen en GET /users."
- S2 Email change (point 4), only the signed-in user on their own account (company admins never change it — users-roles-crud L5):
  - Request: authenticated, body `{ newEmail, currentPassword }`. "Sí, contraseña + link al email nuevo (Recomendado)": wrong password → refused, nothing sent. The new email is normalized like sign-up; same as current → 400; already used by another account → must not reveal it (decide: same success answer without sending, or 409 — justify against account enumeration). Sends a single-use link to the NEW address with a stored hash only, limited lifetime (decide, e.g. 24 h); a new request replaces the previous pending one. Throttled like the other email-sending auth routes.
  - Confirm: with the token from the link. Re-checks the new email is still free (unique constraint race → clear error, nothing changed). Sets the email, marks it verified, invalidates the token.
  - After confirming: "Aviso al viejo y cierro otras sesiones (Recomendado)" — "El dueño real se entera si no fue él; la sesión actual recibe tokens nuevos y sigue." A notification goes to the OLD address (no token in it); every other session ends (bump tokenVersion, revoke refresh tokens) and the confirming request returns new tokens. If the confirm endpoint is public (opened from the email link, maybe another device), define which session "current" is and document it.
  - Pending invitations addressed to the new email are not auto-accepted; they keep working through the normal accept flow.
- S3 Pending invitations (point 5), company-scoped (X-Company-Id):
  - List: every pending (not accepted, not expired) invitation of the active company, with and without an existing account, with email, roles, expiresAt, invitedBy, createdAt; paginated like GET /users; permission `users.view`.
  - Cancel: by invitation id, permission `users.create`; cancelling drops the roles it would grant, so the caller must hold every permission of those roles and the Admin role only by an Admin holder or the platform admin (users-roles-crud S3, `assertMayAssign`). Cancelling removes the pending invitation and an `invited` membership created for it (never an active or disabled one); the link stops working (same `invalid_invitation` as any other dead link). Other company's or unknown id → identical 404.
  - "Sí: invitados solo con su email (Recomendado)" — "Nombre y username aparecen recién cuando acepta. Pendientes con y sin cuenta se listan igual, así no se distingue." GET /users and GET /users/:userId stop exposing name/username (and anything else of the global account) for `invited` members; the pending-invitations list shows the same fields whether or not the email has an account.
- S4 Isolation and docs: new routes in test/isolation.e2e-spec.ts; README error codes and endpoint tables, AGENTS where a rule is new; OpenAPI regenerated.

## Tasks

- T1 S2 S4 — email change (request + confirm), notification, sessions — Risk: item 2 — commit: c1741f6 (code+tests), e2802c7 (docs)
- T2 S3 S4 — list/cancel pending invitations, hide invited members' profile — Risk: item 2 — commit:

## Log

- L1 "Puedes ver si ya esta bien configurado el punto 1?, el punto 2 dejamelo a mi, el punto 4 y 5 quiero que lo implementes / lo demas dejalo por ahora no los quiero"
- L2 Point 1: the T2 review resumed after the session restart and was approved (users-roles-crud L11). Point 2 (push) is the user's. Points 3, 6-9 dropped for now.
- L3 Answers: "Sí, contraseña + link al email nuevo (Recomendado)"; "Aviso al viejo y cierro otras sesiones (Recomendado)"; "Sí: invitados solo con su email (Recomendado)".
- L4 T1: first worker hit a rate limit; a second worker audited the partial work against S2/S4 (no production defects), added tests and docs. Verify (adversarial) met S2/S4. Follow-ups applied: change-password and sign-out-all delete pending email-change links; request replacement atomic (user row FOR UPDATE, one transaction); probes P6 (old inbox links die), P7 (tokens not interchangeable), P9 (victim untouched). Accepted: /auth/reset-password does not cancel a pending change link (confirm still needs a session, and the reset ends sessions; it runs inside @nestjs/authentication). Advisory: taken address answers slightly faster (timing). Checks: tsc 0, lint 0 errors, unit 204, e2e 253 (--maxWorkers=4), build 0, openapi:check 0.
- L5 T1 Gentle AI review review-db5bdefa2b16f41a (c1741f6) approved. Advisories: R1-001 timing side channel on taken addresses (mail queue skipped; throttled 3/h); R3-001 a second request to a taken address still drops the previous pending link (latest request wins; untested); R3-002 coverage strong. Review ran without request context (the task file was not yet in that commit).
