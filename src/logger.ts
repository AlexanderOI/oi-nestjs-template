import { ConsoleLogger, type LogLevel } from '@nestjs/common';
import type { EnvironmentVariables } from '#/config/env.validation';

/** Keys masked in every logged object (not in string messages). */
export const REDACTED_KEYS = [
  'password',
  'authorization',
  'refreshToken',
  'token',
];

/**
 * The app's logger. Production: JSON lines on stdout, without debug and
 * verbose. Elsewhere: readable text with every level.
 */
export function createLogger(
  nodeEnv: EnvironmentVariables['NODE_ENV'],
): ConsoleLogger {
  const production = nodeEnv === 'production';
  const logLevels: LogLevel[] = production
    ? ['log', 'warn', 'error', 'fatal']
    : ['log', 'warn', 'error', 'fatal', 'debug', 'verbose'];
  return new ConsoleLogger({
    json: production,
    logLevels,
    redact: REDACTED_KEYS,
  });
}
