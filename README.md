<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Project setup

```bash
$ bun install
```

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

Inject the database in any provider with `@InjectDrizzle() private readonly db: Database` (`Database` from `src/database.ts`).

## Companies and invitations

One account per person, members of any number of companies with different roles in each. Company-scoped requests send the company id in the `X-Company-Id` header: without it they answer 400 `company_required` (`invalid_company_id` when it is not a UUID), and 403 `not_a_member` when the caller has no active membership there (the same for an unknown company) or `company_inactive` when the company is deactivated. `GET /auth/me` with the header returns the roles and permissions in that company. A company never sees another's data: `test/isolation.e2e-spec.ts` checks every route.

- `POST /auth/sign-up` also creates the user's personal company, named after the username, with the user as its Admin. `SIGNUP_ENABLED=false` turns sign-up off (403 `signup_disabled`).
- `GET /me/companies`: the caller's active memberships in active companies, with role names (no header needed).
- `POST /companies` `{ name, slug? }`: any signed-in user creates a company and becomes its Admin, up to `MAX_COMPANIES_PER_USER` (default 10, the personal one included; 403 `company_limit_reached`). A slug is 3-50 lowercase letters, digits and inner hyphens, derived from the name when absent; a taken one is 409 `slug_taken`. The platform admin has no limit and may send `adminEmail` to invite that email as the Admin instead of joining.
- `PATCH /companies/:id` renames it (`company.edit`, with `X-Company-Id` equal to `:id`).
- Platform admin only: `GET /companies` (paginated with `after`), `GET /companies/:id`, `POST /companies/:id/deactivate` (members lose access at once) and `/reactivate`.
- Invitations: there is no invite route yet; other modules call `InvitationService.invite(companyId, email, invitedBy, roleIds?)` (roles must belong to the company), and the platform admin's `adminEmail` uses it. The invited email gets a single-use link valid 72 h (`APP_URL/accept-invitation?token=...`); a newer invitation replaces it. The client posts the token to `POST /invitations/accept`: a new email also sends `password` (and optionally `username`) and gets a verified account and a token pair; an existing account must send its bearer token and only joins the company. An unknown, used, expired or replaced link, or one of a deactivated company, is 400 `invalid_invitation`. A link only ever joins the company that sent it.
- Environment: `SIGNUP_ENABLED` (default `true`), `MAX_COMPANIES_PER_USER` (default `10`), `APP_URL` (base of the invitation link).

## Roles and permissions

All in the active company (`X-Company-Id`); another company's role id is 404.

- `GET /permissions` (`roles.view`): the company permission catalog grouped by module, with labels. Read-only: permissions are defined in code.
- `GET /roles`, `GET /roles/:id` (`roles.view`): roles with their permissions and member count; the system `Admin` role first, with every company permission.
- `POST /roles` (`roles.create`) `{ name, description?, permissions }`: names are 1-50 characters, unique in the company ignoring case (409 `role_name_taken`); a permission outside the catalog is 400.
- `PATCH /roles/:id` (`roles.edit`): `name`, `description`, `permissions` (replaces the set). `DELETE /roles/:id` (`roles.delete`): its members lose it.
- The `Admin` role cannot be edited or deleted (403 `system_role_readonly`). Nobody grants, changes or removes a permission they do not hold (403 `permission_escalation`); Admins and the platform admin hold them all.

## Background jobs (BullMQ + Redis)

Queues use Redis at `REDIS_URL` (`redis://localhost:6379` by default; `bun run db:up` starts it). Auth emails are sent from the `mail` queue with retries. Workers run in the API process while `QUEUE_WORKERS=true` (default); set it to `false` for API-only instances and run worker instances with it `true`. `/ready` checks Redis too. The e2e tests need no Redis: queues are in-memory fakes; `bun run test:smoke` checks the queues against the real Redis. In production Redis must require a password (in `REDIS_URL`, `rediss://` for TLS) and not be publicly reachable: mail jobs hold links with live tokens. See `AGENTS.md` (Queues) to add a queue.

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

## Compile and run the project

```bash
# development
$ bun run start

# watch mode
$ bun run start:dev

# production mode
$ bun run start:prod
```

## Run tests

```bash
# unit tests
$ bun run test

# e2e tests
$ bun run test:e2e

# smoke tests on the real Redis (opt-in; bun run db:up first)
$ bun run test:smoke

# test coverage
$ bun run test:cov
```

## Deploy (Docker on a VPS)

`docker-compose.prod.yml` runs everything on one server, built there from the repository (no registry):

- `caddy`: publishes ports 80 and 443, gets and renews the Let's Encrypt certificate for `DOMAIN` (`Caddyfile`) and proxies to the app.
- `release`: one-shot, runs `scripts/release.sh` (`bun run release`): `bun run db:migrate`, then `bun run admin:create` when `ADMIN_EMAIL` is set.
- `app`: `node dist/main.js` on Node 24, production dependencies only, non-root, with a `HEALTHCHECK` on `GET /health`. It starts only after `release` exits 0.
- `postgres` and `redis` (with a password, `appendonly`, `noeviction`): volumes, no published ports.

The `Dockerfile` builds both images: `--target release` (bun, every dependency, `drizzle/`, `scripts/`, `src/`) and `--target app`.

### Prerequisites

- Docker Engine with the Compose plugin on the VPS, and ports 80 and 443 open.
- A DNS A record (and AAAA for IPv6) pointing `DOMAIN` to the VPS, before the first deploy: Let's Encrypt checks it.

### `.env.production`

Create it on the VPS next to `docker-compose.prod.yml`. It is git-ignored: never commit it.

| Variable | |
| --- | --- |
| `DOMAIN` | required: the domain Caddy serves, e.g. `api.example.com` |
| `POSTGRES_PASSWORD` | required: `openssl rand -hex 32` (it goes into a URL: letters and digits only) |
| `REDIS_PASSWORD` | required: `openssl rand -hex 32` (same) |
| `JWT_SECRET` | required: at least 32 characters, `openssl rand -base64 32` |
| `APP_URL` | required: the URL the email links point to, e.g. `https://app.example.com` |
| `MAIL_FROM`, `SMTP_URL` | the sender, and `smtp://` / `smtps://` URL; without `SMTP_URL` emails are only logged |
| `CORS_ORIGINS` | browser origins allowed, comma separated (empty disables CORS) |
| `REQUIRE_EMAIL_VERIFICATION`, `THROTTLE_LIMIT`, `QUEUE_WORKERS`, `SWAGGER_ENABLED` | optional, see `src/platform/config/env.validation.ts` |
| `SIGNUP_ENABLED`, `MAX_COMPANIES_PER_USER` | optional: `true` (`false` turns public sign-up off) and `10` (companies a user may create, the personal one included) |
| `SHUTDOWN_DELAY_MS`, `STOP_GRACE_PERIOD` | optional: `0` and `60s` (see below) |
| `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_USERNAME` | optional: the first admin (see [First admin](#first-admin)) |

The compose file sets `NODE_ENV=production`, `PORT=3000`, `TRUST_PROXY=1` (one proxy: Caddy) and builds `DATABASE_URL` and `REDIS_URL` for the internal hostnames from the two passwords: don't set them in the file.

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
4. Runs the release step on its own (`docker compose ... run --rm release`), while the current app keeps serving. If it fails, the script stops there, says the running version was left untouched, and exits 1.
5. `docker compose ... up -d`: replaces the app (and anything else whose image or configuration changed). The release step runs once more first (see below); it is idempotent, so it migrates nothing new.
6. Prints `docker compose ... ps`.

The new migrations are applied while the previous version is still serving: keep them compatible with it (add columns and tables first, drop what the old code uses in a later deploy).

Background, if you run Compose by hand: `--env-file .env.production` is required, because Compose reads the passwords and `DOMAIN` for the `${...}` in `docker-compose.prod.yml` from it, and stops with `required variable ... is missing a value` without it (`env_file:` in the services only passes the file into the containers). A plain `docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build` also runs the release step before the app: when the image or configuration changed Compose recreates the `release` container, otherwise it starts the exited one again, and `app` has `depends_on: release: condition: service_completed_successfully`. But Compose stops the running app container before it runs the release step (it recreates containers before starting them), so if the release fails the site answers 502 until a deploy succeeds. That's why `scripts/deploy.sh` runs the release step first. Never pass `--no-deps` or name only `app`: that skips the release step.

### First admin

Without `ADMIN_EMAIL` the release step migrates, logs `WARNING: ADMIN_EMAIL is not set: skipping admin:create` and the deploy goes on. To create the admin, add `ADMIN_EMAIL` (and `ADMIN_USERNAME` if the part before `@` isn't a valid username) to `.env.production` and run `sh scripts/deploy.sh` again.

The generated password is printed once, in the terminal output of `scripts/deploy.sh`, by step 4 of the deploy that creates the admin: copy it then. `docker compose ... logs release` does not have it: it holds the run from step 5, which only says the admin already exists. Change it with `POST /auth/change-password`. You may leave `ADMIN_EMAIL` set: later runs change nothing.

### Logs

```bash
$ docker compose -f docker-compose.prod.yml --env-file .env.production ps
$ docker compose -f docker-compose.prod.yml --env-file .env.production logs -f app
$ docker compose -f docker-compose.prod.yml --env-file .env.production logs release caddy
```

### When the release step fails

A failed migration or `admin:create` (invalid `ADMIN_EMAIL`, unverified existing account, username taken) exits 1. `scripts/deploy.sh` stops at step 4 with `ERROR: the release step failed: the running version was left untouched` and exits 1: the previous app keeps running and serving, and the new version is never started. The error is in the script's output (the `run --rm` container is removed). Fix the cause (`.env.production`, or a new migration: never edit a committed one) and run `sh scripts/deploy.sh` again. Migrations already applied stay applied.

### Shutdown

On `docker compose stop` or a redeploy the app gets SIGTERM: workers finish their running job, then the server closes after `SHUTDOWN_DELAY_MS` (0: Caddy proxies to a single app without health checks, so there is nothing to drain). Docker kills it after `stop_grace_period` (`STOP_GRACE_PERIOD`, 60 s): keep it above `SHUTDOWN_DELAY_MS` plus the longest job. Behind a load balancer that health-checks `/health`, set `SHUTDOWN_DELAY_MS` above its interval and raise the grace period with it.

See the NestJS [deployment documentation](https://docs.nestjs.com/deployment) for more.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
