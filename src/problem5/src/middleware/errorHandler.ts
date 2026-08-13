// Last stop. Everything that bubbles up lands here and leaves as
// { error: { code, message, details? } }. Stack traces never go on the wire.
import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { env } from '../lib/env.js';
import { AppError } from '../lib/errors.js';

// Postgres foreign_key_violation — e.g. assignee_id pointing at no user.
// Client's fault, not ours: 400, not 500.
const FK_VIOLATION = '23503';

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request body or query',
        details: err.issues,
      },
    });
    return;
  }

  if ((err as { code?: string }).code === FK_VIOLATION) {
    res.status(400).json({
      error: { code: 'VALIDATION_ERROR', message: 'Referenced record does not exist' },
    });
    return;
  }

  if (env.NODE_ENV !== 'production') {
    console.error('[unhandled]', err);
  }
  res.status(500).json({
    error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
  });
};
