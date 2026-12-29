# oi-nest-template

NestJS (ESM) API template with Bun, Drizzle + PostgreSQL, JWT auth, multi-company roles and permissions, invitations, audit log, BullMQ email queue, health checks, OpenAPI docs and Vitest tests.

## Requirements

- [Bun](https://bun.sh)
- Docker, for the local PostgreSQL and Redis (`docker-compose.yml`)

## Quick start

```bash
# install dependencies
$ bun install

# create your local environment file, then edit it
$ cp .env.example .env

# start local PostgreSQL and Redis
$ bun run db:up

# apply the migrations
$ bun run db:migrate

# create the first admin (prints a generated password once)
$ ADMIN_EMAIL=ana@example.com bun run admin:create

# start the API in watch mode (http://localhost:3000)
$ bun run start:dev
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

## API docs

- `/docs`: Swagger UI; `/docs-json`: the OpenAPI document (off in production unless `SWAGGER_ENABLED=true`).
- [`docs/openapi.json`](docs/openapi.json): the same document, committed and generated with `bun run openapi:export`.

## Documentation

- [`docs/guide.md`](docs/guide.md): the full guide.
  - [Companies, roles and members](docs/guide.md#companies-roles-and-members): `X-Company-Id`, endpoints, invitations, rules, error codes, environment.
  - [Background jobs](docs/guide.md#background-jobs-bullmq--redis)
  - [API docs (OpenAPI)](docs/guide.md#api-docs-openapi)
  - [Database](docs/guide.md#database-postgresql--drizzle) and [first admin](docs/guide.md#first-admin)
  - [Deploy (Docker on a VPS)](docs/guide.md#deploy-docker-on-a-vps)
- [`AGENTS.md`](AGENTS.md): the rules for contributors and agents, with the details in:
  - [`docs/architecture.md`](docs/architecture.md): folders, adding a feature, repositories and transactions, migrations, errors, OpenAPI, code style.
  - [`docs/access-control.md`](docs/access-control.md): authentication, permissions, companies, invitations, scoping a module by company.
  - [`docs/background-jobs.md`](docs/background-jobs.md): queues and email.

## License

[MIT](LICENSE.md)
