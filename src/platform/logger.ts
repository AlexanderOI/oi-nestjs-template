import { ConsoleLogger, type LogLevel } from '@nestjs/common';
import type { EnvironmentVariables } from '#/platform/config/env.validation';

// Masked in logged objects only, never in string messages.
export const REDACTED_KEYS = [
  'password',
  'authorization',
  'refreshToken',
  'token',
];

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
