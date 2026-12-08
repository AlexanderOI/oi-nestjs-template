# Feature: users-roles-crud

Endpoints for permissions (read-only list), roles CRUD with permission assignment, and users CRUD with role assignment and invitation links. Built on top of the multi-company feature (`odd/tasks/companies.md`), which goes first: every rule below applies inside the active company.
Status: decisions recorded, not planned yet. Work on `main`, no push.

## Specs (decisions, to be rewritten in company scope when planned)

- S1 Permissions: "Permisos no se puede crear desde el front, solo se pueden pedir una lista". Read-only list, grouped by module with a readable label per permission (answer 15).
- S2 Roles: "Has el crud de roles y que se pueda asignar los permisos a los roles, no se puede eliminar el rol por defecto de Admin". Admin role is read-only (answer 5). Deleting a role in use removes it from its users (answer 6: "Se borra y se les quita a esos usuarios").
- S3 Users: "Has el crud de usuarios y que se pueda asignar los roles a ese usuario, no se le puede poner una contraseña sino que se envia un link para que que inicie sesion y coloque su contraseña".
  - Invitation link: single use, 72 hours, resending invalidates the previous one (answer 8). Accepting sets the password, marks the email verified and returns tokens (answer 9). Username derived from the email, the user may change it when accepting (answer 10).
  - "Delete" deactivates: cannot sign in, sessions cut, history kept, can be reactivated (answer 7).
  - Admin may change a user's email: it becomes unverified, sessions are cut, a link goes to the new email (answer 12).
  - Admin can send a password-reset link; the admin never sees or sets a password (answer 13).
- S4 Security:
  - Escalation: a user can only grant permissions and roles they hold themselves (answer 1).
  - Only an Admin assigns or removes the Admin role (answer 2).
  - The last admin cannot lose the Admin role, be deactivated or deleted; nobody removes their own Admin role (answer 3).
  - Management endpoints never act on the caller's own account (answer 4).
  - Removing roles or deactivating cuts sessions at once: tokens and refresh tokens invalidated (answer 14).
- S5 Public sign-up stays, behind an env flag `SIGNUP_ENABLED` (answer 11).
- S6 Audit log: not now, recorded as pending (answer 16).

## Tasks

(planned after companies)

## Log

- L1 "Bien, ahora quiero ir por los enpoins de roles, permisos y usuarios / Permisos no se puede crear desde el front, solo se pueden pedir una lista / Has el crud de roles y que se pueda asignar los permisos a los roles, no se puede eliminar el rol por defecto de Admin / Has el crud de usuarios y que se pueda asignar los roles a ese usuario, no se le puede poner una contraseña sino que se envia un link para que que inicie sesion y coloque su contraseña / Antes de implementar hasme preguntas de cosas que no estoy teniendo en cuenta sobre seguridad creacion de usuario y contraseña o escenarios que no te estoy contando"
- L2 Form answers (all recommended except 6 = cascade): escalation subset; admin_assign admins; lockout yes; self_edit no; admin_role_edit locked; role_delete_in_use cascade; user_delete deactivate; invite 72h; invite_flow verify_login; username derived; signup flag; email_change reverify; admin_reset yes; session_cut yes; perm_labels grouped; audit later. Note: "Sera multi-empresa, sin embargo esto pensaba implemtarlo en un nuevo feature, recomiendas ahcerlo ahora?"
- L3 Multi-company answers: "Primero empresas, después el CRUD encima (Recomendado)"; "Sí, con roles distintos en cada una (Recomendado)"; "Misma base, columna company_id (Recomendado)"; "Sí, admin de plataforma + Admin por empresa (Recomendado)".
