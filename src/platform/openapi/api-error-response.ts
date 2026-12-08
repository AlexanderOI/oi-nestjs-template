import { ApiResponse } from '@nestjs/swagger';
import { ErrorResponse } from '#/platform/errors/error-response';

export function ApiErrorResponse(status: number, description: string) {
  return ApiResponse({ status, description, type: ErrorResponse });
}
