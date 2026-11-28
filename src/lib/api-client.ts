import type {ApiResponse} from '@/src/types/domain';

export class ApiClientError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly requestId?: string;
  readonly details?: Array<{field?: string; message: string}>;

  constructor(
    code: string,
    message: string,
    statusCode: number,
    requestId?: string,
    details?: Array<{field?: string; message: string}>,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code;
    this.statusCode = statusCode;
    this.requestId = requestId;
    this.details = details;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'FINOVA-UI');

  const response = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  let payload: ApiResponse<T> | null = null;
  try {
    payload = (await response.json()) as ApiResponse<T>;
  } catch {
    throw new ApiClientError(
      'INVALID_RESPONSE',
      'Server mengembalikan respons yang tidak dapat dibaca.',
      response.status,
    );
  }

  if (!response.ok || !payload.ok) {
    const errObj = !payload.ok ? payload.error : null;
    throw new ApiClientError(
      errObj?.code || 'REQUEST_FAILED',
      errObj?.message || `Permintaan gagal dengan status ${response.status}`,
      response.status,
      errObj?.request_id,
      errObj?.details,
    );
  }

  return payload.data;
}
