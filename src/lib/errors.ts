import { DomainError, type ApiError } from '@/domain/types';

export type NormalizedError = ApiError;

export function normalizeError(error: unknown): NormalizedError {
  if (error instanceof DomainError) {
    return { code: error.code, message: error.message };
  }
  if (error && typeof error === 'object') {
    const record = error as { code?: unknown; message?: unknown };
    if (typeof record.message === 'string' && record.message.trim()) {
      return {
        code: typeof record.code === 'string' && record.code.trim() ? record.code : 'error',
        message: record.message,
      };
    }
  }
  if (typeof error === 'string' && error.trim()) {
    return { code: 'error', message: error.trim() };
  }
  return { code: 'unknown', message: '操作没有完成，请重试。' };
}
