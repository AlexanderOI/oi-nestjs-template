import { ConfigService } from '@nestjs/config';
import {
  type EnvironmentVariables,
  validateEnv,
} from '#/platform/config/env.validation';
import { createMailOptions } from '#/platform/mail/mail.config';
import { createStorageOptions } from '#/platform/storage/storage.config';

// Entry point for scripts/deploy.sh: the new image checks the variables it will
// start with, before the running app is replaced. Besides validating them it
// builds the disks and the mail transport, which reject some well-formed values;
// neither connects to anything. Prints no values.
try {
  const config = new ConfigService<EnvironmentVariables, true>(
    validateEnv(process.env),
  );
  createStorageOptions(config);
  createMailOptions(config);

  console.log('Environment variables are valid');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
