// Writes the OpenAPI document of the built app (dist/, with the Swagger
// plugin's DTO schemas) to docs/openapi.json, or checks that it is up to date:
// bun run openapi:export [-- --check]
// Run by Node, not bun: bun does not resolve the #/* imports of dist/.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export interface OpenApiExportIo {
  log(message: string): void;
  error(message: string): void;
}

const PLACEHOLDERS: Record<string, string> = {
  DATABASE_URL: 'postgres://openapi:openapi@127.0.0.1:1/openapi',
  JWT_SECRET: 'openapi-export-placeholder-not-a-secret',
  APP_URL: 'http://localhost',
};

// Returns the exit code. --check writes nothing.
export function writeOpenApiFile(
  content: string,
  file: string,
  { check }: { check: boolean },
  io: OpenApiExportIo,
  name = file,
): number {
  if (check) {
    const current = existsSync(file)
      ? readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
      : undefined;

    if (current === content) {
      io.log(`${name} is up to date.`);
      return 0;
    }

    io.error(
      `${name} is out of date: run bun run openapi:export and commit it.`,
    );

    return 1;
  }

  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  io.log(`Wrote ${name}`);

  return 0;
}

// PLACEHOLDERS fill only what AppModule refuses to start without. ConfigModule
// reads ./.env when AppModule is imported: it is imported from an empty folder,
// so no .env is ever read. preview builds the module graph without
// instantiating providers, so no database, Redis or SMTP connection is opened.
export async function buildOpenApiJson(): Promise<string> {
  for (const [key, value] of Object.entries(PLACEHOLDERS)) {
    if (!process.env[key]) process.env[key] = value;
  }

  const cwd = process.cwd();
  const empty = mkdtempSync(join(tmpdir(), 'openapi-export-'));
  process.chdir(empty);

  try {
    const { NestFactory } = await import('@nestjs/core');
    const { AppModule } = await import('#/app.module');
    const { API_INFO } = await import('#/configure-app');
    const { createOpenApiDocument, serializeOpenApiDocument } =
      await import('#/platform/openapi/openapi');

    const app = await NestFactory.create(AppModule, {
      preview: true,
      abortOnError: false,
      logger: ['error'],
    });

    try {
      return serializeOpenApiDocument(createOpenApiDocument(app, API_INFO));
    } finally {
      await app.close();
    }
  } finally {
    process.chdir(cwd);
    rmdirSync(empty);
  }
}

if (import.meta.main) {
  const file = resolve(import.meta.dirname, '../docs/openapi.json');
  process.exitCode = writeOpenApiFile(
    await buildOpenApiJson(),
    file,
    { check: process.argv.includes('--check') },
    console,
    'docs/openapi.json',
  );
}
