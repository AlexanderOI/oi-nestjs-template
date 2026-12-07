import type { WorkerHost } from '@nestjs/bullmq';
import type { Provider, Type } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import type { EnvironmentVariables } from '#/config/env.validation';

/**
 * Registers a `@Processor()` class only when QUEUE_WORKERS is true. With
 * false the provider is `null`, so @nestjs/bullmq finds no processor and
 * starts no worker: an API-only instance that still adds jobs.
 *
 * Use it in the feature module's providers instead of the class itself:
 * `providers: [MailJobs, workerProvider(MailProcessor)]`.
 */
export function workerProvider(processor: Type<WorkerHost>): Provider {
  return {
    provide: processor,
    inject: [ConfigService, ModuleRef],
    useFactory: (
      config: ConfigService<EnvironmentVariables, true>,
      moduleRef: ModuleRef,
    ) =>
      config.get('QUEUE_WORKERS', { infer: true })
        ? moduleRef.create(processor)
        : null,
  };
}
