// What changed when the app moved online: login limits, setup code, daily job, backup and restore, races.
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { testDb } from './helpers.js';
import { createApp } from '../src/app.js';
import { todayStr, syncLoan } from '../src/ledger.js';
import { MIGRATIONS } from '../src/schema.js';

const PIN = '654321';

async function boot(opts = {}) {
  const db = await testDb();
  const app = createApp(db, { today: () => '2025-03-10', serveClient: false, ...opts });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const t = { db, token: null };
  t.call = async (method, url, body, headers = {}) => {
    const raw = Buffer.isBuffer(body);
    const res = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', ...(t.token ? { authorization: `Bearer ${t.token}` } : {}), ...headers },
      body: raw ? body : body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  t.start = async () => { t.token = (await t.call('POST', '/auth/setup', { pin: PIN })).body.token; };
  t.close = async () => { server.close(); await db.close(); };
  return t;
}

async function seed(t) {
  const p = (await t.call('POST', '/people', { name: 'Ramesh' })).body;
  const loan = (await t.call('POST', '/loans', { person_id: p.id, direction: 'lent', start_date: '2025-01-05', amount: 10000000, rate_percent: 3 })).body;
  await t.call('POST', '/entries', { kind: 'payment', loan_id: loan.id, date: '2025-02-06', amount: 300000 });
  await t.call('POST', '/entries', { kind: 'expense', date: '2025-03-01', amount: 5000, category: 'Other', note: 'चाय' });
  return { p, loan };
}

test('today is the date in India even when the server runs on UTC', () => {
  assert.equal(todayStr(new Date('2025-03-09T19:00:00Z')), '2025-03-10');
  assert.equal(todayStr(new Date('2025-03-09T18:00:00Z')), '2025-03-09');
});

test('online, the first PIN needs the setup code', async () => {
  const t = await boot({ setupCode: 'open-sesame' });
  try {
    assert.deepEqual((await t.call('GET', '/auth/status')).body, { pinSet: false, setupCode: true });
    assert.equal((await t.call('POST', '/auth/setup', { pin: PIN })).status, 401);
    assert.equal((await t.call('POST', '/auth/setup', { pin: PIN, code: 'nope' })).status, 401);
    assert.equal((await t.call('POST', '/auth/setup', { pin: PIN, code: 'open-sesame' })).status, 200);
    assert.equal((await t.call('POST', '/auth/setup', { pin: PIN, code: 'open-sesame' })).status, 403);
  } finally { await t.close(); }
  const u = await boot({ setupCode: undefined, setupCodeRequired: true }); // deployed but the code was never configured
  try { assert.equal((await u.call('POST', '/auth/setup', { pin: PIN, code: '' })).status, 401); } finally { await u.close(); }
});

test('wrong PINs lock, even many at once, and the right PIN does not get through while locked', async () => {
  const t = await boot();
  try {
    await t.start();
    const tries = await Promise.all(Array.from({ length: 12 }, () => t.call('POST', '/auth/login', { pin: '000000' })));
    assert.equal(tries.filter((r) => r.status === 401).length, 5);
    assert.equal(tries.filter((r) => r.status === 429).length, 7);
    const r = await t.call('POST', '/auth/login', { pin: PIN });
    assert.equal(r.status, 429);
    assert.ok(r.body.retryInSeconds > 0 && r.body.retryInSeconds <= 900);
    assert.equal((await t.call('GET', '/people')).status, 200); // a phone that is already logged in keeps working
    await t.db.run("UPDATE khaata.login_failures SET ts = now() - interval '16 minutes'");
    assert.equal((await t.call('POST', '/auth/login', { pin: PIN })).status, 200);
  } finally { await t.close(); }
});

test('the daily job needs its secret and posts interest', async () => {
  const t = await boot({ cronSecret: 's3cret' });
  try {
    assert.equal((await t.call('GET', '/cron/daily')).status, 401);
    assert.equal((await t.call('GET', '/cron/daily', null, { authorization: 'Bearer s3cret' })).status, 200);
  } finally { await t.close(); }
  const u = await boot({ cronSecret: undefined });
  try { assert.equal((await u.call('GET', '/cron/daily', null, { authorization: 'Bearer undefined' })).status, 401); } finally { await u.close(); }
});

test('two devices syncing the same loan at once do not charge interest twice', async () => {
  const t = await boot();
  try {
    await t.start();
    const { loan } = await seed(t);
    await Promise.all(Array.from({ length: 6 }, () => syncLoan(t.db, loan.id, '2025-06-10')));
    const n = await t.db.get("SELECT count(*) AS n FROM khaata.entries WHERE loan_id = ? AND kind = 'interest' AND NOT voided", loan.id);
    assert.equal(n.n, 5); // Feb, Mar, Apr, May, Jun
  } finally { await t.close(); }
});

test('backup and restore: a new, empty app gets everything back and can carry on', async () => {
  const a = await boot();
  const b = await boot();
  try {
    await a.start();
    const { loan } = await seed(a);
    const backup = (await a.call('GET', '/backup')).body;
    assert.ok(!JSON.stringify(backup).includes('"pin"'));
    assert.equal(backup.tables.sessions, undefined);

    await b.start();
    await b.call('POST', '/people', { name: 'Will be replaced' });
    const r = await b.call('POST', '/restore', zlib.gzipSync(JSON.stringify(backup)), { 'content-encoding': 'gzip' });
    assert.equal(r.status, 200);
    assert.deepEqual((await b.call('GET', `/loans/${loan.id}`)).body, (await a.call('GET', `/loans/${loan.id}`)).body);
    assert.deepEqual((await b.call('GET', '/people')).body.map((p) => p.name), ['Ramesh']);
    assert.equal((await b.call('POST', '/people', { name: 'New' })).status, 201); // ids continue after the restored ones

    // Bad files change nothing.
    assert.equal((await b.call('POST', '/restore', { hello: 1 })).status, 400);
    const broken = structuredClone(backup);
    broken.tables.loans[0].person_id = 999;
    assert.equal((await b.call('POST', '/restore', broken)).status, 400);
    assert.deepEqual((await b.call('GET', '/people')).body.map((p) => p.name), ['New', 'Ramesh']);
    b.token = null;
    assert.equal((await b.call('POST', '/restore', backup)).status, 401);
    assert.equal((await b.call('GET', '/backup')).status, 401);
  } finally { await a.close(); await b.close(); }
});

test('odd ids and dates are refused, not crashes', async () => {
  const t = await boot();
  try {
    await t.start();
    assert.equal((await t.call('GET', '/people/abc')).status, 400);
    assert.equal((await t.call('GET', '/loans/999')).status, 404);
    assert.equal((await t.call('POST', '/entries', { kind: 'expense', date: '2025-02-31', amount: 100 })).status, 400);
    assert.equal((await t.call('POST', '/auth/login')).status, 401);
    assert.equal((await t.call('POST', '/import/parse?mapping=%7Bbad', Buffer.from('x'), { 'content-type': 'application/octet-stream' })).status, 400);
  } finally { await t.close(); }
});

test('loans closed before the closing day was stored get it from the history', async () => {
  const db = await testDb();
  try {
    await db.run('ALTER TABLE khaata.loans DROP COLUMN closed_on');
    const person = await db.insert("INSERT INTO khaata.people(name) VALUES('Test Borrower')");
    const add = (status) => db.insert("INSERT INTO khaata.loans(person_id, direction, start_date, status) VALUES(?, 'lent', '2025-01-05', ?)", person, status);
    const [closed, unknown, active] = [await add('closed'), await add('closed'), await add('active')];
    // 20:00 UTC is already the next day in India.
    await db.run("INSERT INTO khaata.audit_log(ts, action, entity, entity_id, detail) VALUES('2025-03-09T20:00:00Z', 'update', 'loan', ?, ?::jsonb)",
      closed, JSON.stringify({ before: { status: 'active' }, changes: { status: 'closed' } }));
    await db.script(MIGRATIONS[1]);
    const day = async (id) => (await db.get('SELECT closed_on FROM khaata.loans WHERE id = ?', id)).closed_on;
    assert.deepEqual([await day(closed), await day(unknown), await day(active)], ['2025-03-10', null, null]);
  } finally { await db.close(); }
});
