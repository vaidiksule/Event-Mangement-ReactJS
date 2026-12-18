import crypto from 'node:crypto';
import { getSetting, setSetting } from './db.js';

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function hashPin(pin, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(pin, salt, 32).toString('hex');
  return { salt, hash };
}

function verifyPin(pin, { salt, hash }) {
  const test = crypto.scryptSync(pin, salt, 32);
  const real = Buffer.from(hash, 'hex');
  return test.length === real.length && crypto.timingSafeEqual(test, real);
}

export function pinIsSet(db) {
  return getSetting(db, 'pin') !== null;
}

export function validPinFormat(pin) {
  return typeof pin === 'string' && /^\d{4,8}$/.test(pin);
}

export function setPin(db, pin) {
  setSetting(db, 'pin', hashPin(pin));
}

const failures = { count: 0, until: 0 };

export function login(db, pin) {
  const now = Date.now();
  if (failures.until > now) return { error: 'locked', retryInSeconds: Math.ceil((failures.until - now) / 1000) };
  const stored = getSetting(db, 'pin');
  if (!stored || typeof pin !== 'string' || !verifyPin(pin, stored)) {
    failures.count += 1;
    if (failures.count >= 5) {
      failures.until = now + 60_000;
      failures.count = 0;
    }
    return { error: 'wrong' };
  }
  failures.count = 0;
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions(token_hash) VALUES(?)').run(sha(token));
  return { token };
}

export function logout(db, token) {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
}

export function logoutAll(db) {
  db.prepare('DELETE FROM sessions').run();
}

export function tokenValid(db, token) {
  if (!token) return false;
  return !!db.prepare('SELECT 1 FROM sessions WHERE token_hash = ?').get(sha(token));
}

export function requireAuth(db) {
  return (req, res, next) => {
    const header = req.get('authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : req.query.token;
    if (!tokenValid(db, token)) return res.status(401).json({ error: 'unauthorized' });
    req.token = token;
    next();
  };
}
