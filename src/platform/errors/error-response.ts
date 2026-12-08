import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { ErrorBody } from '#/platform/errors/all-exceptions.filter';

// The body AllExceptionsFilter answers, for the OpenAPI document.
export class ErrorResponse implements ErrorBody {
  @ApiProperty({ example: 400 })
  statusCode: number;

  @ApiProperty({ example: 'Bad Request' })
  error: string;

  @ApiProperty({
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    description: 'The list of messages for a validation error',
    example: ['email must be an email'],
  })
  message: string | string[];

  @ApiPropertyOptional({
    description: 'Stable, for clients to branch on',
    example: 'missing_credentials',
  })
  code?: string;
}
