import type { WorkerHost } from '@nestjs/bullmq';
import type { Provider, Type } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import type { EnvironmentVariables } from '#/platform/config/env.validation';

// With QUEUE_WORKERS=false the provider is null: @nestjs/bullmq starts no worker.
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
