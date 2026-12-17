import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Req,
  Res,
} from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { ConfigService } from '@nestjs/config';
import {
  InjectDisk,
  serveFile,
  serveSignedUrl,
  StorageDisk,
} from '@nestjs/storage';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { EnvironmentVariables } from '#/platform/config/env.validation';
import { ApiErrorResponse } from '#/platform/openapi/api-error-response';
import { GLOBAL_LIMIT } from '#/platform/openapi/error-descriptions';
import { PRIVATE_DISK, PUBLIC_DISK } from '#/platform/storage/storage.config';

/**
 * Serves the disks with STORAGE_DRIVER=local (development and tests). With s3
 * the private bucket serves its own signed URLs and the CDN the public one, so
 * both routes answer 404. helmet() sends Cross-Origin-Resource-Policy:
 * same-origin, which would stop a frontend on another origin from embedding
 * the files; a public file and a valid signed URL are meant to be fetched from
 * anywhere, so both routes answer cross-origin.
 */
@ApiTags('files')
@Public()
@Controller()
export class FilesController {
  constructor(
    private readonly configService: ConfigService<EnvironmentVariables, true>,
    @InjectDisk(PUBLIC_DISK) private readonly publicFiles: StorageDisk,
    @InjectDisk(PRIVATE_DISK) private readonly privateFiles: StorageDisk,
  ) {}

  @ApiOperation({
    summary: 'Download a private file through its signed URL',
    description:
      'Only with `STORAGE_DRIVER=local`: the URLs `signedUrl()` returns on the private disk point here and expire. With `s3` they point at the bucket and this route answers 404.',
  })
  @ApiOkResponse({ description: 'The file' })
  @ApiErrorResponse(403, 'Invalid or expired signed URL')
  @ApiErrorResponse(404, 'No such file, or `STORAGE_DRIVER=s3`')
  @ApiErrorResponse(429, GLOBAL_LIMIT)
  @Get('files')
  download(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.prepareResponse(res);

    return serveSignedUrl(this.privateFiles, { req, res });
  }

  @ApiOperation({
    summary: 'A public file (avatars, logos)',
    description:
      'Only with `STORAGE_DRIVER=local`: the URLs `url()` returns on the public disk point here. With `s3` they point at `S3_PUBLIC_URL` and this route answers 404.',
  })
  @ApiParam({ name: 'key', type: String, example: 'avatars/2f1c0d6e.png' })
  @ApiOkResponse({ description: 'The file' })
  @ApiErrorResponse(404, 'No such file, or `STORAGE_DRIVER=s3`')
  @ApiErrorResponse(429, GLOBAL_LIMIT)
  @Get('public/*key')
  serve(
    @Param('key') key: string[],
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.prepareResponse(res);

    return serveFile(this.publicFiles, key.join('/'), {
      req,
      res,
      disposition: 'inline',
    });
  }

  private prepareResponse(res: Response) {
    if (this.configService.get('STORAGE_DRIVER', { infer: true }) === 's3') {
      throw new NotFoundException();
    }

    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  }
}
