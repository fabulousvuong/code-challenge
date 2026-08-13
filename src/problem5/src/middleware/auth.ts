// Bearer-token gate. Verifies `Authorization: Bearer <jwt>` and hangs the
// caller off req.user.
//
// It deliberately does not hit the DB. There is no register endpoint and no
// user-delete endpoint, so a token cannot outlive its user. Add either one and
// this needs a user lookup plus a revocation story (token version, jti
// blocklist) — not just the lookup.
import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../lib/errors.js';
import { verifyToken } from '../lib/jwt.js';

declare module 'express-serve-static-core' {
  interface Request {
    user?: { id: string; email: string };
  }
}

export const requireAuth = (req: Request, _res: Response, next: NextFunction): void => {
  const header = req.header('authorization');
  if (!header?.startsWith('Bearer ')) {
    return next(AppError.unauthorized('Missing or malformed Authorization header'));
  }
  try {
    const payload = verifyToken(header.slice('Bearer '.length).trim());
    req.user = { id: payload.sub, email: payload.email };
    next();
  } catch {
    // Expired, malformed and wrong-secret all collapse to one message. The
    // client should treat them identically anyway, and the difference is
    // information an attacker can use.
    next(AppError.unauthorized('Invalid or expired token'));
  }
};
