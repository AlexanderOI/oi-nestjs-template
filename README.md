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

In production, run `bun run db:migrate` as a release step before the new version starts; the app never migrates at boot.

## First admin

After the migrations (they seed the `admin` role, which holds every permission), create the first admin:

```bash
$ bun run db:migrate
$ ADMIN_EMAIL=ana@example.com ADMIN_NAME=Ana bun run admin:create
```

- `ADMIN_EMAIL` (required): the admin's email.
- `ADMIN_NAME` (optional, default `Admin`).
- `ADMIN_USERNAME` (optional, default the part of the email before `@`). It follows the sign-up rule (3-30 characters: lowercase letters, numbers or `_`), so an email like `ana.lopez@...` needs `ADMIN_USERNAME=ana_lopez`.

It connects with `DATABASE_URL`, creates a verified user with the `admin` role, and prints a generated password once: sign in and change it with `POST /auth/change-password`. Running it again for the same email prints no password and changes nothing but making sure the user has the `admin` role. An existing account is promoted only if its email is verified: anyone may sign up with that email before the script runs. It exits 1 without a valid `ADMIN_EMAIL`, when the account exists but is not verified, when the username is taken, or when the `admin` role is missing (run `bun run db:migrate` first).

Inject the database in any provider with `@InjectDrizzle() private readonly db: Database` (`Database` from `src/database.ts`).

## Background jobs (BullMQ + Redis)

Queues use Redis at `REDIS_URL` (`redis://localhost:6379` by default; `bun run db:up` starts it). Auth emails are sent from the `mail` queue with retries. Workers run in the API process while `QUEUE_WORKERS=true` (default); set it to `false` for API-only instances and run worker instances with it `true`. `/ready` checks Redis too. The e2e tests need no Redis: queues are in-memory fakes; `bun run test:smoke` checks the queues against the real Redis. In production Redis must require a password (in `REDIS_URL`, `rediss://` for TLS) and not be publicly reachable: mail jobs hold links with live tokens. See `AGENTS.md` (Queues) to add a queue.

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

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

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
