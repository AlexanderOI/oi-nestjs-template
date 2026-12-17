import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StorageModule } from '@nestjs/storage';
import { FilesController } from '#/platform/storage/files.controller';
import { createStorageOptions } from '#/platform/storage/storage.config';

// StorageModule is global: any module injects a disk with
// @InjectDisk(PUBLIC_DISK) or @InjectDisk(PRIVATE_DISK).
@Module({
  imports: [
    StorageModule.forRootAsync({
      inject: [ConfigService],
      useFactory: createStorageOptions,
    }),
  ],
  controllers: [FilesController],
})
export class FileStorageModule {}
