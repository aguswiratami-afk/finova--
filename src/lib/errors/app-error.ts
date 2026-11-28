import type {ApiErrorDetail, ApiErrorEnvelope} from '@/src/types/domain';

export type AppErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'TENANT_ACCESS_DENIED'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'BAD_REQUEST'
  | 'PAYLOAD_TOO_LARGE'
  | 'RATE_LIMITED'
  | 'SERVICE_UNAVAILABLE'
  | 'INTERNAL_ERROR';

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly statusCode: number;
  readonly details?: ApiErrorDetail[];

  constructor(
    code: AppErrorCode,
    message: string,
    statusCode = 400,
    details?: ApiErrorDetail[],
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export function toErrorEnvelope(
  error: unknown,
  requestId: string,
  correlationId: string,
): {statusCode: number; body: ApiErrorEnvelope} {
  if (error instanceof AppError) {
    return {
      statusCode: error.statusCode,
      body: {
        ok: false,
        error: {
          code: error.code,
          message: error.message,
          request_id: requestId,
          correlation_id: correlationId,
          ...(error.details ? {details: error.details} : {}),
        },
      },
    };
  }

  return {
    statusCode: 500,
    body: {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Terjadi kesalahan internal server. Silakan coba kembali.',
        request_id: requestId,
        correlation_id: correlationId,
      },
    },
  };
}
