import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { AppError, hash, safePath } from '../lib/files.mjs';

const sessionAge = 12 * 60 * 60;
const cookieName = 'ctf_session';
const cookieOptions = 'HttpOnly; SameSite=Strict; Path=/';

async function readToken(state) {
  const file = await safePath(state, 'access-token', { missing: true });
  try {
    await fs.writeFile(file, crypto.randomBytes(24).toString('hex') + '\n', {
      mode: 0o600,
      flag: 'wx',
    });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  return (await fs.readFile(await safePath(state, 'access-token'), 'utf8')).trim();
}

function prune(map, now) {
  for (const [key, expires] of map) {
    if (expires <= now) map.delete(key);
  }
}

export async function createAuth(state, token) {
  const secret = token || (await readToken(state));
  if (secret.length < 16)
    throw new Error('CTF_ACCESS_TOKEN must be at least 16 characters.');

  const digest = Buffer.from(hash(secret), 'hex');
  const sessions = new Map();
  const attempts = new Map();

  function limitAttempts(req) {
    const ip = req.socket.remoteAddress;
    const now = Date.now();
    for (const [key, rate] of attempts) {
      if (rate.until <= now) attempts.delete(key);
    }
    const rate = attempts.get(ip) || { count: 0, until: now + 60000 };
    if (++rate.count > 10)
      throw new AppError('Too many attempts. Retry in one minute.', 429);
    attempts.set(ip, rate);
  }

  return {
    limitAttempts,
    login(res, supplied) {
      if (
        typeof supplied !== 'string' ||
        !crypto.timingSafeEqual(Buffer.from(hash(supplied), 'hex'), digest)
      ) {
        throw new AppError('Incorrect token.', 401);
      }
      const now = Date.now();
      prune(sessions, now);
      const session = crypto.randomBytes(32).toString('hex');
      sessions.set(session, now + sessionAge * 1000);
      res.setHeader(
        'Set-Cookie',
        `${cookieName}=${session}; ${cookieOptions}; Max-Age=${sessionAge}`,
      );
      return { ok: true };
    },
    requireSession(req) {
      const session = req.headers.cookie
        ?.split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith(`${cookieName}=`))
        ?.slice(cookieName.length + 1);
      const expires = sessions.get(session);
      if (!expires || expires <= Date.now()) throw new AppError('Sign in required.', 401);
      return session;
    },
    logout(res, session) {
      sessions.delete(session);
      res.setHeader('Set-Cookie', `${cookieName}=; ${cookieOptions}; Max-Age=0`);
      return { ok: true };
    },
  };
}
