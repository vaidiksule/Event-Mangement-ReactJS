import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { getSetting, setSetting } from './db.js';

const scrypt = promisify(crypto.scrypt);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

const SESSION_DAYS = 180;
// Wrong PINs allowed in 15 minutes: from one address, and from everywhere together. The app is on the public
// internet, so guessing has to be hopeless: at 60 per 15 minutes a 6 digit PIN takes months on average.
const WINDOW_MIN = 15;
const MAX_PER_IP = 5;
const MAX_TOTAL = 60;

async function hashPin(pin, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: (await scrypt(pin, salt, 32)).toString('hex') };
}

async function verifyPin(pin, { salt, hash }) {
  const test = await scrypt(pin, salt, 32);
  const real = Buffer.from(hash, 'hex');
  return test.length === real.length && crypto.timingSafeEqual(test, real);
}

export const pinIsSet = async (db) => (await getSetting(db, 'pin')) !== null;

export const validPinFormat = (pin) => typeof pin === 'string' && /^\d{6,12}$/.test(pin);

export const setPin = async (db, pin) => setSetting(db, 'pin', await hashPin(pin));

/** First PIN. Returns false if someone already set one (safe when two requests race). */
export async function claimPin(db, pin) {
  const rows = await db.all("INSERT INTO khaata.settings(key, value) VALUES('pin', ?::jsonb) ON CONFLICT(key) DO NOTHING RETURNING key", JSON.stringify(await hashPin(pin)));
  return rows.length === 1;
}

export function sameSecret(a, b) {
  return typeof a === 'string' && typeof b === 'string' && crypto.timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));
}

/**
 * Count a try before checking it, so many tries sent at once cannot slip past the limit.
 * Returns { locked: seconds } or { id } to clear when the try turns out to be right.
 */
export async function startAttempt(db, ip) {
  await db.run(`DELETE FROM khaata.login_failures WHERE ts < now() - interval '1 day'`);
  const id = await db.insert('INSERT INTO khaata.login_failures(ip) VALUES(?)', ip);
  const c = await db.get(
    `SELECT count(*) FILTER (WHERE ip = ?) AS mine, count(*) AS total,
       ceil(extract(epoch FROM coalesce(min(ts) FILTER (WHERE ip = ?), min(ts)) + interval '${WINDOW_MIN} minutes' - now()))::int AS wait
     FROM khaata.login_failures WHERE ts > now() - interval '${WINDOW_MIN} minutes' AND id <= ?`, ip, ip, id);
  if (c.mine > MAX_PER_IP || c.total > MAX_TOTAL) {
    await db.run('DELETE FROM khaata.login_failures WHERE id = ?', id); // refused tries do not extend the wait
    return { locked: Math.max(1, c.wait) };
  }
  return { id };
}

export const clearAttempts = (db, ip) => db.run('DELETE FROM khaata.login_failures WHERE ip = ?', ip);

export async function newSession(db) {
  const token = crypto.randomBytes(32).toString('hex');
  await db.run('INSERT INTO khaata.sessions(token_hash) VALUES(?)', sha(token));
  return token;
}

/** Check the PIN: { ok } | { error: 'wrong' } | { error: 'locked', retryInSeconds } */
export async function checkPin(db, pin, ip) {
  const attempt = await startAttempt(db, ip);
  if (attempt.locked) return { error: 'locked', retryInSeconds: attempt.locked };
  const stored = await getSetting(db, 'pin');
  if (!stored || typeof pin !== 'string' || pin.length > 64 || !(await verifyPin(pin, stored))) return { error: 'wrong' };
  await clearAttempts(db, ip);
  return { ok: true };
}

export async function login(db, pin, ip) {
  const r = await checkPin(db, pin, ip);
  return r.ok ? { token: await newSession(db) } : r;
}

export const logout = (db, token) => db.run('DELETE FROM khaata.sessions WHERE token_hash = ?', sha(token));
export const logoutAll = (db) => db.run('DELETE FROM khaata.sessions');

export async function tokenValid(db, token) {
  if (!token) return false;
  return !!(await db.get(`SELECT 1 FROM khaata.sessions WHERE token_hash = ? AND created_at > now() - interval '${SESSION_DAYS} days'`, sha(token)));
}

export function requireAuth(db) {
  return async (req, res, next) => {
    const header = req.get('authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!(await tokenValid(db, token))) return res.status(401).json({ error: 'unauthorized' });
    req.token = token;
    next();
  };
}
