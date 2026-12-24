import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(argon2);
const DEFAULTS = { memory: 19_456, passes: 2, parallelism: 1 };
const MAX_AT_ONCE = 4;

// Each hash uses 19 MB, so a burst of sign-ins has to queue rather than fill the memory.
let running = 0;
const waiting: (() => void)[] = [];
async function hashWith(password: string, nonce: Buffer, p: typeof DEFAULTS): Promise<Buffer> {
  if (running >= MAX_AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve));
  else running++;
  try {
    return await derive('argon2id', { message: password.normalize('NFKC'), nonce, tagLength: 32, ...p });
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

const b64 = (b: Buffer) => b.toString('base64').replace(/=+$/, '');

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const p = DEFAULTS;
  return `$argon2id$v=19$m=${p.memory},t=${p.passes},p=${p.parallelism}$${b64(salt)}$${b64(await hashWith(password, salt, p))}`;
}

const DECOY = `$argon2id$v=19$m=${DEFAULTS.memory},t=${DEFAULTS.passes},p=1$${b64(randomBytes(16))}$${b64(randomBytes(32))}`;

/** Does the same work when there is no hash, so timing does not reveal which accounts exist. */
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const parts = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/.exec(stored ?? DECOY);
  if (!parts) throw new Error('Unknown password format');
  const [, m, t, p, salt, hash] = parts;
  const expected = Buffer.from(hash!, 'base64');
  const actual = await hashWith(password, Buffer.from(salt!, 'base64'), { memory: Number(m), passes: Number(t), parallelism: Number(p) });
  return timingSafeEqual(actual, expected) && stored !== null;
}
