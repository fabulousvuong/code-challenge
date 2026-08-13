// Every error the app throws on purpose. The central handler turns these into
// the documented `{ error: { code, message, details? } }` body.

export type AppErrorCode =
  'UNAUTHORIZED' | 'INVALID_CREDENTIALS' | 'VALIDATION_ERROR' | 'NOT_FOUND' | 'INTERNAL_ERROR';

export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: AppErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }

  static unauthorized(message = 'Authentication required'): AppError {
    return new AppError(401, 'UNAUTHORIZED', message);
  }

  // Same code, same message for wrong password and unknown email. Never
  // confirm whether an address is registered.
  static invalidCredentials(): AppError {
    return new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  static notFound(message = 'Resource not found'): AppError {
    return new AppError(404, 'NOT_FOUND', message);
  }
}
