import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { STATUS_CODES } from 'node:http';

/** The body of every error response. */
export interface ErrorBody {
  statusCode: number;
  /** The HTTP status phrase, e.g. `Not Found`. */
  error: string;
  /** What went wrong; a list for validation errors. */
  message: string | string[];
  /** A stable code clients can branch on, e.g. `missing_credentials`. */
  code?: string;
}

/**
 * Turns every error into an `ErrorBody`. HttpExceptions keep their status and
 * message; anything else is logged and answered with a generic 500, so
 * internal details never reach the client.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost) {
    // Only HTTP is answered here; other transports keep their own handling.
    if (host.getType() !== 'http') throw exception;

    const body =
      exception instanceof HttpException
        ? fromHttpException(exception)
        : this.internalError(exception);
    const { httpAdapter } = this.adapterHost;
    httpAdapter.reply(
      host.switchToHttp().getResponse(),
      body,
      body.statusCode,
    );
  }

  private internalError(exception: unknown): ErrorBody {
    this.logger.error(
      'Unhandled error',
      exception instanceof Error ? exception.stack : exception,
    );
    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      error: 'Internal Server Error',
      message: 'Internal server error',
    };
  }
}

function fromHttpException(exception: HttpException): ErrorBody {
  const statusCode = exception.getStatus();
  const response = exception.getResponse();
  const fields: Record<string, unknown> =
    typeof response === 'object' && response !== null
      ? (response as Record<string, unknown>)
      : { message: response };

  // `code` is ours; `errorCode` is what @nestjs/authentication sends.
  const code = [fields.code, fields.errorCode].find(
    (value): value is string => typeof value === 'string',
  );
  // @nestjs/authentication puts the code in `error` too: use the status phrase then.
  const error =
    typeof fields.error === 'string' && fields.error !== code
      ? fields.error
      : (STATUS_CODES[statusCode] ?? 'Error');
  const message =
    typeof fields.message === 'string' || Array.isArray(fields.message)
      ? (fields.message as string | string[])
      : exception.message;

  return { statusCode, error, message, ...(code && { code }) };
}
