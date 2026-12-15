export interface ServiceError {
  status: number;
  code: string;
  message: string;
  details?: unknown;
  retryAfterSeconds?: number;
}

export type ServiceResult<T> = { ok: true; data: T } | { ok: false; error: ServiceError };

export function succeed<T>(data: T): ServiceResult<T> {
  return { ok: true, data };
}

export function fail<T>(
  status: number,
  code: string,
  message: string,
  details?: unknown,
): ServiceResult<T> {
  return { ok: false, error: { status, code, message, details } };
}
