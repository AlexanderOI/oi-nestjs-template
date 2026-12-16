import { EnvironmentVariables } from '#/platform/config/env.validation';
import { e2eEnv } from './support/e2e-env.js';

// `bun run` loads .env into the environment and ConfigModule reads .env for
// whatever is still unset: pin every variable with a default to that default,
// so the suite never inherits a developer's REQUIRE_EMAIL_VERIFICATION=true.
const defaults = Object.entries(new EnvironmentVariables()) as [
  string,
  string | number | boolean | string[] | undefined,
][];

for (const [name, value] of defaults) {
  if (value === undefined || name in e2eEnv) continue;

  process.env[name] = Array.isArray(value) ? value.join(',') : String(value);
}
