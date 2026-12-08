# Feature: bullmq-queues

Background jobs with `@nestjs/bullmq` on Redis. Auth emails move from the request to a queue with retries.
Work on `main`, one commit per task, no push. The parent commits; workers never run git add/commit.

## Specs

- S1 Backend: "Redis (Recomendado)". Redis in `docker-compose.yml`; connection from a validated `REDIS_URL` (`redis://` or `rediss://`).
- S2 Workers: "Mismo proceso, apagables con env (Recomendado)" — "QUEUE_WORKERS=true por defecto. En producción podés tener instancias solo-API y solo-worker con la misma imagen."
- S3 Mails: "Sí, ambos mails (Recomendado)" — "Los mails de verificación y de reset pasan a la cola; resend-verification deja de devolver 500 si el SMTP falla."
- S4 Tests: "Cola falsa en memoria (Recomendado)" — "Los e2e siguen sin Docker y son rápidos; el processor real se ejecuta en el momento."
- S5 Default job options: 5 attempts, exponential backoff, completed and failed jobs are removed so Redis does not grow forever.
- S6 Readiness and shutdown: `/ready` also checks Redis with a timeout; workers close gracefully on SIGTERM, finishing the job in progress.
- S7 Job data is serializable (`{ template, to, data }`), mapped to mail classes through a template registry; a fixed job id avoids sending the same email twice when a request is retried.
- S8 Docs: `AGENTS.md` "Queues" replaces "Not installed yet" with the recipe for adding a queue (register, producer, `<feature>.processor.ts`, tests); README updated.
- S9 Out of scope: Redis storage for the rate limiter, a queue dashboard.

## Tasks

- T1 S1 S2 S4 S5 — infrastructure: deps, docker-compose Redis, `REDIS_URL`/`QUEUE_WORKERS`, `src/queue/queue.module.ts`, test fake — route: worker — commit: 2848594
- T2 S6 — Redis readiness check and graceful worker shutdown — route: worker — commit: 0cd707f
- T3 S3 S4 S7 — auth emails through the mail queue — route: worker — commit: a947a5b
- T4 S8 — docs (AGENTS.md, README) — route: inline — commit: 5f378f8
- T5 S3 S6 — verifier fix D1: bounded enqueue when Redis is down — route: worker — commit: 59119d7
- T6 — review advisories R1-001, R1-002, R3-001..R3-003, R4-001, R4-002 + opt-in Redis smoke test (L8) — route: worker — commit: 6e1b744
- T7 — trim comments to non-obvious logic and business rules, convention in AGENTS.md (L8) — route: worker — commit: d4f8485
- T8 — readability advisories (HOUR, SHUTDOWN_DELAY_MS comment, redis settle, backoff literal), restore 4 non-obvious src comments, 2 verifier tests, tests may comment more (L9) — route: worker — commit: ad90cf9

## Log

- L1 User: "Ahora quiero que iniciers con la implementacion de colas con BullMQ, inicia con el Plan y yo apruebo"
- L2 User answers: Redis (Recomendado); Mismo proceso, apagables con env (Recomendado); Sí, ambos mails (Recomendado); Cola falsa en memoria (Recomendado).
- L3 User: "Bien, ahora empieza con la implementacion, trabajaremos siempre en main hasta que diga otra cosa, no hace falta otra rama o worktree por ahora ya que estoy solo en este desarollo y no es implementaciones grandes sino progresivos"
- L4 Plan tests (former T4) ship with each task's behavior, not as a separate task.
- L5 Verify (gentle-ai-verify): S1, S2, S4-S9 met; S3 partial — D1: with Redis unreachable `queue.add` never settles (sign-up/resend hang). Fixed with a bounded enqueue (`addJob`, `ENQUEUE_TIMEOUT_MS` 3000) plus a worker-discovery test; real-Redis behavior not verified (Docker not running).
- L6 User: "Ya estan redis y la  base de datos en docker, aunque la db que estoy usando ya esta en local"
- L7 Smoke test on real Redis (gentle-ai-verify, PGlite + in-memory mail, private prefix): /ready, sign-up mail processed, jobId dedupe, 5 retries then failed (nothing logged, R4-001), SIGTERM waits for the active job, QUEUE_WORKERS=false leaves jobs waiting, connections closed — all pass. Native review review-8054b003f7e11c4e approved; advisories R1-001, R1-002, R3-001..R3-003, R4-001, R4-002 open.
- L8 User: "Has las sugerencias, pero estoy viendo algo que no me gusta en tu codigo, hay demasiados comentarios, la mayoria obvios, y otros muy facil de entender leyecdo el codigo o de pos su ya se sabe para que esta, quiero que solo mantengas solo lo que no se entienda rapido o que explique alguna logica de negocio importante, guarda esto en tu memoria"
- L9 User: "En las pruebas o archivos specs si puedes comentar mas, en los otros archivos de src es donde no quiero tantos comentarios, puedes seguir con los cuatro arreglos"
