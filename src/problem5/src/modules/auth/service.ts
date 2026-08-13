import { db } from '../../lib/db.js';
import { AppError } from '../../lib/errors.js';
import { signToken } from '../../lib/jwt.js';
import { DUMMY_HASH, verifyPassword } from '../../lib/password.js';
import type { LoginInput } from './schema.js';

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
}

export async function login({ email, password }: LoginInput) {
  const { rows } = await db.query<UserRow>(
    'SELECT id, email, name, password_hash FROM users WHERE email = $1',
    [email],
  );
  const user = rows[0];

  // Hash even when there is no such user, against a dummy of the right shape.
  // Unknown email and wrong password then cost the same wall time — the
  // identical error message would leak nothing, but the timing would.
  const ok = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !ok) throw AppError.invalidCredentials();

  return {
    token: signToken({ sub: user.id, email: user.email }),
    user: { id: user.id, email: user.email, name: user.name },
  };
}
