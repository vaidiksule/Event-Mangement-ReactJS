import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { testDb } from './helpers.js';
import { createApp } from '../src/app.js';
import { parseStatement } from '../src/statements/index.js';
import { parseAmount, parseDateText, counterparty, counterpartyKey } from '../src/statements/util.js';
import { suggest, findDuplicate, fingerprints } from '../src/importer.js';

const R = (n) => n * 100;
const fx = (name) => fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', name));
const summary = (r) => r.txns.map((t) => `${t.date} ${t.direction} ${t.amount / 100}`);

test('dates: Indian day-first, month names, ISO, Excel serials', () => {
  assert.equal(parseDateText('01/12/24'), '2024-12-01');
  assert.equal(parseDateText('15-03-2025'), '2025-03-15');
  assert.equal(parseDateText('5 Dec 2024'), '2024-12-05');
  assert.equal(parseDateText('05-Dec-24'), '2024-12-05');
  assert.equal(parseDateText('Dec 05, 2024'), '2024-12-05');
  assert.equal(parseDateText('2024-12-05 10:30'), '2024-12-05');
  assert.equal(parseDateText('31/02/2024'), null);
  assert.equal(parseDateText('hello'), null);
});

test('amounts: separators, currency words, signs and Dr/Cr', () => {
  assert.deepEqual(parseAmount('1,05,000.50'), { paise: 10500050, sign: 0, drcr: null });
  assert.equal(parseAmount('₹500').paise, 50000);
  assert.deepEqual([parseAmount('- Rs.600').paise, parseAmount('- Rs.600').sign], [60000, -1]);
  assert.equal(parseAmount('+ Rs.2500').sign, 1);
  assert.deepEqual([parseAmount('1,200.00 Dr').sign, parseAmount('1,200.00 CR').sign], [-1, 1]);
  assert.equal(parseAmount('(250.00)').sign, -1);
  assert.equal(parseAmount(''), null);
  assert.equal(parseAmount('abc'), null);
  assert.equal(parseAmount(0), null);
});

test('counterparty names are pulled out of UPI / PhonePe narrations', () => {
  assert.equal(counterparty('UPI-SURESH JADHAV-sureshj@ybl-HDFC0000001-433412345678-NA'), 'SURESH JADHAV');
  assert.equal(counterparty('UPI/DR/433412345679/SWIGGY/ICICI/swiggy@icici/ORDER'), 'SWIGGY');
  assert.equal(counterparty('Paid to RAMESH PATIL'), 'RAMESH PATIL');
  assert.equal(counterparty('Received from Suresh Jadhav'), 'Suresh Jadhav');
  assert.equal(counterparty('UPI/CR/433412345678/SURESH JADHAV OKHDFC/sureshj@ybl'), 'SURESH JADHAV');
  assert.equal(counterparty('UPI/DR/1/UNCLE MOHAN SBIN/mohan@oksbi/LOAN'), 'UNCLE MOHAN');
  assert.equal(counterpartyKey('UPI-Suresh  Jadhav-x@ybl-1'), 'SURESH JADHAV');
});

test('CSV with a preamble and separate debit / credit columns', async () => {
  const r = await parseStatement({ buffer: fx('bank_hdfc_style.csv') });
  assert.deepEqual(summary(r), ['2024-12-01 in 5000', '2024-12-02 out 452.5', '2024-12-03 out 10000', '2024-12-05 out 2000', '2024-12-10 in 512']);
});

test('CSV with one Amount column and a Dr/Cr column, quoted commas', async () => {
  const r = await parseStatement({ buffer: fx('bank_amount_drcr.csv') });
  assert.deepEqual(summary(r), ['2024-12-01 in 3000', '2024-12-02 out 1250.75']);
  assert.match(r.txns[1].description, /BIG BAZAAR, MUMBAI/);
  assert.deepEqual(r.warnings, []);
});

test('Paytm-style signed amounts', async () => {
  assert.deepEqual(summary(await parseStatement({ buffer: fx('paytm_style.csv') })), ['2024-12-04 out 600', '2024-12-05 in 2500']);
});

test('Excel file with a title block and real date cells', async () => {
  const r = await parseStatement({ buffer: fx('bank.xlsx') });
  assert.equal(r.format, 'xlsx');
  assert.deepEqual(summary(r), ['2024-12-01 in 7000', '2024-12-02 out 1500']);
});

test('PhonePe PDF, whether a transaction is one line or several', async () => {
  for (const f of ['phonepe_blocks.pdf', 'phonepe_oneline.pdf']) {
    const r = await parseStatement({ buffer: fx(f) });
    assert.equal(r.format, 'phonepe-pdf');
    assert.deepEqual(summary(r), ['2024-12-05 out 2000', '2024-12-06 in 5000', '2024-12-07 out 299']);
    assert.equal(r.txns[0].description, 'Paid to RAMESH PATIL');
  }
});

test('bank PDF: direction comes from the running balance, narration wraps onto the next line', async () => {
  const r = await parseStatement({ buffer: fx('bank_columns.pdf') });
  assert.equal(r.format, 'bank-pdf');
  assert.deepEqual(summary(r), ['2024-12-01 in 5000', '2024-12-02 out 452.5', '2024-12-04 out 10000', '2024-12-09 out 2000']);
  assert.match(r.txns[0].description, /SURESH JADHAV/);
  assert.deepEqual(r.warnings, []);
});

test('password protected PDF asks for the password, rejects a wrong one, opens with the right one', async () => {
  await assert.rejects(parseStatement({ buffer: fx('bank_columns_protected.pdf') }), { code: 'password_required' });
  await assert.rejects(parseStatement({ buffer: fx('bank_columns_protected.pdf'), password: 'nope' }), { code: 'password_wrong' });
  assert.equal((await parseStatement({ buffer: fx('bank_columns_protected.pdf'), password: 'secret123' })).txns.length, 4);
});

test('unknown layouts ask for a column mapping, and a manual mapping works', async () => {
  const csv = Buffer.from('When;What;Out;In\n01.12.2024;Chai;20;\n02.12.2024;Refund;;50\n');
  await assert.rejects(parseStatement({ buffer: csv }), (e) => e.code === 'needs_mapping' && e.headers.includes('When'));
  const r = await parseStatement({ buffer: csv, mapping: { date: 0, desc: 1, debit: 2, credit: 3 } });
  assert.deepEqual(summary(r), ['2024-12-01 out 20', '2024-12-02 in 50']);
});

test('rejects old .xls, empty and junk files with a clear code', async () => {
  await assert.rejects(parseStatement({ buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]) }), { code: 'xls_unsupported' });
  await assert.rejects(parseStatement({ buffer: Buffer.alloc(0) }), { code: 'bad_file' });
  await assert.rejects(parseStatement({ buffer: Buffer.from('just some words\nnothing useful') }), { code: 'needs_mapping' });
});

// ---------- suggestions ----------

const people = [{ id: 1, name: 'Suresh Jadhav' }, { id: 2, name: 'Uncle Mohan' }, { id: 3, name: 'Ramesh Patil' }, { id: 4, name: 'Ramesh Kale' }];
const loans = [
  { id: 10, person_id: 1, direction: 'lent', start_date: '2024-10-01', totalOwed: R(50000) },
  { id: 11, person_id: 2, direction: 'borrowed', start_date: '2024-10-01', totalOwed: R(100000) },
];
const ctx = { people, loans, rules: new Map(), categories: ['Food & Groceries', 'Hotel & Eating out', 'Bills & Utilities', 'Travel & Fuel', 'Other'] };
const tx = (description, direction, amount = R(1000)) => ({ date: '2024-12-01', description, direction, amount });

test('credit from a borrower is a payment on their loan; payment to a lender is a repayment', () => {
  const a = suggest(tx('UPI-SURESH JADHAV-sureshj@ybl-HDFC-1-NA', 'in'), ctx);
  assert.deepEqual([a.kind, a.person_id, a.loan_id, a.confidence], ['receive', 1, 10, 'high']);
  const b = suggest(tx('Paid to UNCLE MOHAN', 'out'), ctx);
  assert.deepEqual([b.kind, b.person_id, b.loan_id], ['repay', 2, 11]);
});

test('household payees become categorised expenses, cash withdrawals are ignored, bank interest is income', () => {
  assert.deepEqual([suggest(tx('UPI-SWIGGY-swiggy@icici-ICIC-1', 'out'), ctx).kind, suggest(tx('UPI-SWIGGY-swiggy@icici-ICIC-1', 'out'), ctx).category], ['expense', 'Hotel & Eating out']);
  assert.equal(suggest(tx('ATM WDL 12345 MUMBAI', 'out'), ctx).kind, 'ignore');
  const i = suggest(tx('INT.PD:01-10-2024 TO 01-12-2024', 'in'), ctx);
  assert.deepEqual([i.kind, i.category], ['income', 'Interest']);
  const unknown = suggest(tx('UPI-XYZ TRADERS-x@ybl-1', 'out'), ctx);
  assert.equal(unknown.confidence, 'low');
  assert.ok(unknown.issues.includes('category_guess'));
});

test('ambiguous first names ask which person; unknown senders are low confidence', () => {
  const a = suggest(tx('Received from RAMESH', 'in'), ctx);
  assert.deepEqual(a.issues, ['person_ambiguous']);
  assert.deepEqual(a.candidates.map((c) => c.id).sort(), [3, 4]);
  assert.equal(suggest(tx('UPI-NOBODY KNOWN-x@ybl-1', 'in'), ctx).confidence, 'low');
});

test('a remembered rule beats guessing', () => {
  const rules = new Map([
    ['XYZ TRADERS', { action: 'expense', category: 'Bills & Utilities' }],
    ['SOME CHAI', { action: 'ignore' }],
    ['MOHAN BHAI', { action: 'person', person_id: 2 }],
  ]);
  const c = { ...ctx, rules };
  assert.deepEqual([suggest(tx('UPI-XYZ TRADERS-x@ybl-1', 'out'), c).category, suggest(tx('UPI-XYZ TRADERS-x@ybl-1', 'out'), c).reason], ['Bills & Utilities', 'rule']);
  assert.equal(suggest(tx('UPI-SOME CHAI-x@ybl-1', 'out'), c).kind, 'ignore');
  assert.equal(suggest(tx('UPI-MOHAN BHAI-x@ybl-1', 'out'), c).kind, 'repay');
});

test('duplicates of hand-typed entries are found; money direction must agree', () => {
  const existing = [
    { id: 5, date: '2024-12-02', kind: 'payment', amount: R(5000), direction: 'lent', person_name: 'Suresh Jadhav' },
    { id: 6, date: '2024-12-01', kind: 'expense', amount: R(452.5), category: 'Hotel & Eating out' },
  ];
  assert.equal(findDuplicate({ date: '2024-12-01', amount: R(5000), direction: 'in' }, existing).entry_id, 5);
  assert.equal(findDuplicate({ date: '2024-12-01', amount: R(5000), direction: 'out' }, existing), null);
  assert.equal(findDuplicate({ date: '2024-12-09', amount: R(5000), direction: 'in' }, existing), null);
  assert.equal(findDuplicate({ date: '2024-12-01', amount: R(452.5), direction: 'out' }, existing).entry_id, 6);
});

test('identical lines on one day get different fingerprints, and the same file gives the same ones', () => {
  const t = { date: '2024-12-01', description: 'CHAI', amount: R(10), direction: 'out' };
  const a = fingerprints([t, t, { ...t, amount: R(20) }]);
  assert.equal(new Set(a).size, 3);
  assert.deepEqual(fingerprints([t, t, { ...t, amount: R(20) }]), a);
});

// ---------- API ----------

async function boot() {
  const db = await testDb();
  const app = createApp(db, { today: () => '2024-12-20', serveClient: false });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  let token = null;
  const call = async (method, url, body, raw, extra = {}) => {
    const res = await fetch(base + url, {
      method,
      headers: { ...(raw ? { 'content-type': 'application/octet-stream' } : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra },
      body: raw ?? (body ? JSON.stringify(body) : undefined),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  token = (await call('POST', '/auth/setup', { pin: '654321' })).body.token;
  return { db, call, close: async () => { server.close(); await db.close(); } };
}

test('import flow: review, save with remembering, re-upload is a no-op, rules apply next time', async () => {
  const t = await boot();
  try {
    const suresh = (await t.call('POST', '/people', { name: 'Suresh Jadhav' })).body;
    const mohan = (await t.call('POST', '/people', { name: 'Uncle Mohan' })).body;
    const lent = (await t.call('POST', '/loans', { person_id: suresh.id, direction: 'lent', start_date: '2024-11-01', amount: R(50000), rate_percent: 3 })).body;
    const borrowed = (await t.call('POST', '/loans', { person_id: mohan.id, direction: 'borrowed', start_date: '2024-11-01', amount: R(100000), rate_percent: 1 })).body;
    // typed by hand earlier: the same 452.50 Swiggy order
    await t.call('POST', '/entries', { kind: 'expense', date: '2024-12-02', amount: R(452.5), category: 'Hotel & Eating out' });

    const up = await t.call('POST', '/import/parse?filename=stmt.csv', null, fx('bank_hdfc_style.csv'));
    assert.equal(up.status, 200);
    assert.equal(up.body.total, 5);
    const bySure = up.body.rows.find((r) => /SURESH/.test(r.description));
    assert.deepEqual([bySure.suggestion.kind, bySure.suggestion.loan_id, bySure.selected], ['receive', lent.id, true]);
    const swiggy = up.body.rows.find((r) => /SWIGGY/.test(r.description));
    assert.ok(swiggy.duplicate);
    assert.equal(swiggy.selected, false);
    assert.equal(up.body.rows.find((r) => /ATM/.test(r.description)).suggestion.kind, 'ignore');

    const items = up.body.rows.map((r) => ({
      fingerprint: r.fingerprint, date: r.date, amount: r.amount, direction: r.direction, description: r.description,
      kind: r.suggestion.kind, person_id: r.suggestion.person_id ?? undefined, loan_id: r.suggestion.loan_id ?? undefined,
      category: r.suggestion.category ?? undefined, key: r.suggestion.key, remember: true,
    })).filter((i) => !/SWIGGY/.test(i.description)); // the user unticks the duplicate
    const saved = await t.call('POST', '/import/commit', { filename: 'stmt.csv', account: 'HDFC', format: 'csv', items });
    assert.equal(saved.status, 201);
    assert.deepEqual(saved.body, { saved: 3, ignored: 1, skipped: 0 });

    const l1 = (await t.call('GET', `/loans/${lent.id}`)).body;
    assert.equal(l1.rows.filter((r) => r.kind === 'payment').length, 1);
    const l2 = (await t.call('GET', `/loans/${borrowed.id}`)).body;
    assert.equal(l2.rows.filter((r) => r.kind === 'payment').length, 1);
    const exps = (await t.call('GET', '/entries?kind=expense')).body;
    assert.equal(exps.length, 1); // only the hand-typed one: the duplicate was not imported twice

    // upload again: everything reviewed is gone from the list; committing it again changes nothing
    const again = await t.call('POST', '/import/parse', null, fx('bank_hdfc_style.csv'));
    assert.equal(again.body.alreadyImported, 4);
    assert.equal(again.body.rows.length, 1); // the Swiggy line the user left out
    const re = await t.call('POST', '/import/commit', { items });
    assert.deepEqual(re.body, { saved: 0, ignored: 0, skipped: 4 });

    // rules were remembered: a second statement from the same payees needs no corrections
    const rules = await t.db.all('SELECT key, action FROM khaata.import_rules ORDER BY key');
    assert.ok(rules.find((r) => r.key === 'SURESH JADHAV' && r.action === 'person'));
    assert.ok(rules.find((r) => r.action === 'ignore'));
  } finally { await t.close(); }
});

test('import API: errors are reported with codes, and nonsense is rejected', async () => {
  const t = await boot();
  try {
    const pw = await t.call('POST', '/import/parse', null, fx('bank_columns_protected.pdf'));
    assert.deepEqual([pw.status, pw.body.error], [422, 'password_required']);
    const ok = await t.call('POST', '/import/parse', null, fx('bank_columns_protected.pdf'), { 'x-statement-password': 'secret123' });
    assert.equal(ok.body.total, 4);
    const map = await t.call('POST', '/import/parse', null, Buffer.from('When;What;Out;In\n01.12.2024;Chai;20;\n'));
    assert.deepEqual([map.status, map.body.error], [422, 'needs_mapping']);
    assert.deepEqual(map.body.headers, ['When', 'What', 'Out', 'In']);
    const fp = 'a'.repeat(24);
    const wrongWay = await t.call('POST', '/import/commit', { items: [{ fingerprint: fp, date: '2024-12-01', amount: 100, direction: 'in', kind: 'expense', category: 'Other' }] });
    assert.equal(wrongWay.status, 400);
    assert.equal((await t.call('POST', '/import/commit', { items: [] })).status, 400);
    assert.equal((await t.call('POST', '/import/commit', { items: [{ fingerprint: 'zz', date: '2024-12-01', amount: 100, direction: 'out', kind: 'expense' }] })).status, 400);
  } finally { await t.close(); }
});
