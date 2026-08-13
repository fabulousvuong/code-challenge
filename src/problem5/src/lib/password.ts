// Password hashing on node:crypto scrypt. No native module, so `pnpm install`
// needs no compiler and no postinstall script.
//
// ponytail: N = 2^15 (~32 MB, ~50 ms per hash) trades cost for login latency.
// Raise N (and maxmem with it) if the latency budget allows.
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const OPTS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEY_LEN = 32;
const SALT_LEN = 16;

const derive = (password: string, salt: Buffer, keyLen: number): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scrypt(password, salt, keyLen, OPTS, (err, key) => (err ? reject(err) : resolve(key)));
  });

// Stored as `scrypt$<salt-b64>$<key-b64>`. The scheme tag is there so a future
// algorithm change can be rolled out per-row instead of big-bang.
export const hashPassword = async (password: string): Promise<string> => {
  const salt = randomBytes(SALT_LEN);
  const key = await derive(password, salt, KEY_LEN);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
};

// Constant-time. Returns false rather than throwing on a malformed stored
// hash, so a corrupt row is a failed login and not a 500.
export const verifyPassword = async (password: string, stored: string): Promise<boolean> => {
  const [scheme, saltB64, keyB64] = stored.split('$');
  if (scheme !== 'scrypt' || !saltB64 || !keyB64) return false;

  const expected = Buffer.from(keyB64, 'base64');
  if (expected.length !== KEY_LEN) return false;

  const actual = await derive(password, Buffer.from(saltB64, 'base64'), KEY_LEN);
  return timingSafeEqual(actual, expected);
};

// Well-formed hash of nothing. Login runs verifyPassword against this when the
// email is unknown, so "no such user" costs the same wall time as "wrong
// password" — no timing oracle on top of the identical error message.
export const DUMMY_HASH = `scrypt$${Buffer.alloc(SALT_LEN).toString('base64')}$${Buffer.alloc(KEY_LEN).toString('base64')}`;
