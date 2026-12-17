import { randomUUID } from 'node:crypto';
import {
  applyDecorators,
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  mixin,
  type NestInterceptor,
  PayloadTooLargeException,
  type Type,
  UnsupportedMediaTypeException,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { type StoredUpload, uploadToDisk } from '@nestjs/storage';
import { ApiBody, ApiConsumes } from '@nestjs/swagger';
import { ApiErrorResponse } from '#/platform/openapi/api-error-response';
import {
  fileRequired,
  fileTooLarge,
  unsupportedFileType,
} from '#/platform/openapi/error-descriptions';
import { IMMUTABLE_CACHE_CONTROL } from '#/platform/storage/file-types';
import {
  type DiskName,
  PRIVATE_DISK,
  PUBLIC_DISK,
} from '#/platform/storage/storage.config';

export interface UploadFileOptions {
  field: string;
  disk?: DiskName;
  folder: string;
  contentTypes: string[];
  maxSize: number;
}

/**
 * Streams the multipart field `field` onto `disk` (default `private`) at
 * `<folder>/<uuid>.<ext>` before the handler runs; `@UploadedFile()` then holds
 * a StoredUpload. The type is detected from the bytes (415
 * `unsupported_file_type`), a file over `maxSize` is refused without leaving
 * a partial file (413 `file_too_large`), and a request without the file is
 * 400 `file_required`. Also documents the multipart body and those errors.
 */
export function UploadFile({
  field,
  disk = PRIVATE_DISK,
  folder,
  contentTypes,
  maxSize,
}: UploadFileOptions) {
  const storage = uploadToDisk({
    disk,
    contentTypes,
    key: (file) => `${folder}/${randomUUID()}${file.extension}`,
    cacheControl: disk === PUBLIC_DISK ? IMMUTABLE_CACHE_CONTROL : undefined,
  });

  return applyDecorators(
    UseInterceptors(
      uploadInterceptor(
        field,
        FileInterceptor(field, {
          storage,
          limits: { fileSize: maxSize, files: 1 },
        }),
      ),
    ),
    ApiConsumes('multipart/form-data'),
    ApiBody({
      schema: {
        type: 'object',
        required: [field],
        properties: { [field]: { type: 'string', format: 'binary' } },
      },
    }),
    ApiErrorResponse(400, fileRequired(field)),
    ApiErrorResponse(413, fileTooLarge(maxSize)),
    ApiErrorResponse(415, unsupportedFileType(contentTypes)),
  );
}

// Wraps multer's interceptor: its 413 and 415 get a stable `code`, and a
// request without the file stops before the handler.
function uploadInterceptor(
  field: string,
  Multer: Type<NestInterceptor>,
): Type<NestInterceptor> {
  @Injectable()
  class UploadInterceptor implements NestInterceptor {
    private readonly multer = new Multer();

    async intercept(context: ExecutionContext, next: CallHandler) {
      const request = context
        .switchToHttp()
        .getRequest<{ file?: StoredUpload }>();
      const requireFile: CallHandler = {
        handle: () => {
          if (!request.file) throw missingFile(field);
          return next.handle();
        },
      };

      try {
        return await this.multer.intercept(context, requireFile);
      } catch (error) {
        throw withCode(error);
      }
    }
  }

  return mixin(UploadInterceptor);
}

function missingFile(field: string) {
  return new BadRequestException({
    message: `Attach the file as the "${field}" field`,
    code: 'file_required',
  });
}

function withCode(error: unknown) {
  if (error instanceof PayloadTooLargeException) {
    return new PayloadTooLargeException({
      message: error.message,
      code: 'file_too_large',
    });
  }

  if (error instanceof UnsupportedMediaTypeException) {
    return new UnsupportedMediaTypeException({
      message: error.message,
      code: 'unsupported_file_type',
    });
  }

  return error;
}
