import test from 'node:test';
import assert from 'node:assert/strict';
import { testDb } from './helpers.js';
import { createApp } from '../src/app.js';

const R = (n) => n * 100;

async function boot(todayValue = '2025-03-10') {
  const db = await testDb();
  const clock = { today: todayValue };
  const app = createApp(db, { today: () => clock.today, serveClient: false });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  let token = null;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, body: json };
  };
  return { db, clock, call, setToken: (t) => (token = t), close: async () => { server.close(); await db.close(); } };
}

test('API requires a PIN and a session', async () => {
  const t = await boot();
  try {
    assert.equal((await t.call('GET', '/people')).status, 401);
    assert.equal((await t.call('GET', '/auth/status')).body.pinSet, false);
    assert.equal((await t.call('POST', '/auth/setup', { pin: 'abc' })).status, 400);
    const setup = await t.call('POST', '/auth/setup', { pin: '654321' });
    assert.equal(setup.status, 200);
    assert.equal((await t.call('POST', '/auth/setup', { pin: '111111' })).status, 403);
    assert.equal((await t.call('POST', '/auth/login', { pin: '000000' })).status, 401);
    t.setToken(setup.body.token);
    assert.equal((await t.call('GET', '/people')).status, 200);
  } finally { await t.close(); }
});

test('lending flow: loan, automatic interest, part payment, penalty, edit, void', async () => {
  const t = await boot('2025-03-10');
  try {
    t.setToken((await t.call('POST', '/auth/setup', { pin: '654321' })).body.token);
    const person = (await t.call('POST', '/people', { name: 'Ramesh' })).body;
    assert.equal((await t.call('POST', '/people', { name: 'ramesh' })).status, 409);

    const created = await t.call('POST', '/loans', {
      person_id: person.id, direction: 'lent', start_date: '2025-01-05', amount: R(100000),
      rate_percent: 3, rate_period: 'month', expected_monthly: R(3000), penalty_type: 'fixed', penalty_value: R(200),
    });
    assert.equal(created.status, 201);
    const loanId = created.body.id;
    // Cycles ending Feb 5 and Mar 5 -> two interest charges, and two penalties since nothing was paid.
    assert.equal(created.body.summary.interestDue, R(6000));
    assert.equal(created.body.summary.penaltyDue, R(400));
    assert.equal(created.body.summary.overdue, true);
    assert.equal(created.body.summary.nextDueDate, '2025-04-05');

    // Back-dated part payment in February removes that month's penalty (3000 paid >= 3000 expected).
    const pay = await t.call('POST', '/entries', { kind: 'payment', loan_id: loanId, date: '2025-02-01', amount: R(3000) });
    assert.equal(pay.status, 201);
    let loan = (await t.call('GET', `/loans/${loanId}`)).body;
    assert.equal(loan.summary.penaltyDue, R(200)); // only March's remains
    // Allocation order is penalty, interest, principal: Feb payment arrived before any interest/penalty, so principal drops.
    assert.equal(loan.summary.principal, R(100000 - 3000));

    // Editing an automatic charge locks it; recalculating restores it.
    const penalty = loan.rows.find((r) => r.kind === 'penalty');
    assert.ok(penalty);
    await t.call('PATCH', `/entries/${penalty.id}`, { amount: R(50) });
    loan = (await t.call('GET', `/loans/${loanId}`)).body;
    assert.equal(loan.summary.penaltyDue, R(50));
    loan = (await t.call('POST', `/loans/${loanId}/recalculate`)).body;
    assert.equal(loan.summary.penaltyDue, R(200));

    // Voiding an automatic charge keeps it removed.
    const penalty2 = loan.rows.find((r) => r.kind === 'penalty');
    await t.call('DELETE', `/entries/${penalty2.id}`);
    loan = (await t.call('GET', `/loans/${loanId}`)).body;
    assert.equal(loan.summary.penaltyDue, 0);
    assert.equal((await t.call('POST', '/close')).status, 200);
    loan = (await t.call('GET', `/loans/${loanId}`)).body;
    assert.equal(loan.summary.penaltyDue, 0);
  } finally { await t.close(); }
});

test('changing loan terms does not rewrite earlier months', async () => {
  const t = await boot('2025-03-10');
  try {
    t.setToken((await t.call('POST', '/auth/setup', { pin: '654321' })).body.token);
    const person = (await t.call('POST', '/people', { name: 'Sita' })).body;
    const loan = (await t.call('POST', '/loans', { person_id: person.id, direction: 'lent', start_date: '2025-01-05', amount: R(100000), rate_percent: 3 })).body;
    assert.equal(loan.summary.interestDue, R(6000));
    const changed = (await t.call('PATCH', `/loans/${loan.id}`, { rate_percent: 2 })).body;
    assert.equal(changed.summary.interestDue, R(6000)); // history kept at 3%
    t.clock.today = '2025-04-10';
    const later = (await t.call('GET', `/loans/${loan.id}`)).body;
    assert.equal(later.summary.interestDue, R(6000) + R(2000)); // April cycle at 2%
  } finally { await t.close(); }
});

test('expenses, borrowed money, dashboard and register', async () => {
  const t = await boot('2025-03-10');
  try {
    t.setToken((await t.call('POST', '/auth/setup', { pin: '654321' })).body.token);
    await t.call('POST', '/entries', { kind: 'expense', date: '2025-03-02', amount: R(1800), category: 'Hotel & Eating out', note: 'Dinner' });
    await t.call('POST', '/entries', { kind: 'expense', date: '2025-03-04', amount: R(500), category: 'Food & Groceries' });
    const lender = (await t.call('POST', '/people', { name: 'Uncle' })).body;
    const borrowed = (await t.call('POST', '/loans', { person_id: lender.id, direction: 'borrowed', start_date: '2025-02-01', amount: R(50000), rate_percent: 1 })).body;
    assert.equal(borrowed.summary.interestDue, R(500));
    const borrower = (await t.call('POST', '/people', { name: 'Mohan' })).body;
    const lent = (await t.call('POST', '/loans', { person_id: borrower.id, direction: 'lent', start_date: '2025-02-10', amount: R(20000), rate_percent: 3 })).body;
    await t.call('POST', '/entries', { kind: 'payment', loan_id: lent.id, date: '2025-03-10', amount: R(1000) });

    const d = (await t.call('GET', '/dashboard?month=2025-03')).body;
    assert.equal(d.totals.lentPrincipal, R(19600));
    assert.equal(d.totals.borrowedPrincipal, R(50000));
    assert.equal(d.thisMonth.expenses, R(2300));
    assert.equal(d.thisMonth.interestReceived, R(600)); // interest is posted first on the due date; the 1000 settles 600 interest, 400 to principal
    assert.equal(d.thisMonth.in, R(1000));
    assert.equal(d.byCategory[0].category, 'Hotel & Eating out');
    assert.equal(d.trend.length, 6);

    const reg = (await t.call('GET', '/register?month=2025-03')).body;
    const mohan = reg.rows.find((r) => r.person === 'Mohan');
    assert.equal(mohan.paid, R(1000));
    assert.equal(mohan.closing, mohan.opening + mohan.interest + mohan.penalty + mohan.disbursed - mohan.paid - mohan.waived);
  } finally { await t.close(); }
});

test('validation rejects bad input', async () => {
  const t = await boot();
  try {
    t.setToken((await t.call('POST', '/auth/setup', { pin: '654321' })).body.token);
    assert.equal((await t.call('POST', '/entries', { kind: 'expense', date: '2025-13-40', amount: 100 })).status, 400);
    assert.equal((await t.call('POST', '/entries', { kind: 'expense', date: '2025-03-01', amount: -5 })).status, 400);
    assert.equal((await t.call('POST', '/entries', { kind: 'payment', date: '2025-03-01', amount: 100 })).status, 400);
    assert.equal((await t.call('POST', '/loans', { person_id: 999, direction: 'lent', start_date: '2025-03-01', amount: 100 })).status, 400);
  } finally { await t.close(); }
});

test('quick entry: parse free text, then commit the confirmed drafts in one go', async () => {
  const t = await boot('2025-03-10');
  try {
    t.setToken((await t.call('POST', '/auth/setup', { pin: '654321' })).body.token);
    const suresh = (await t.call('POST', '/people', { name: 'Suresh Jadhav' })).body;
    const loan = (await t.call('POST', '/loans', { person_id: suresh.id, direction: 'lent', start_date: '2025-03-01', amount: R(50000), rate_percent: 3 })).body;

    const parsed = (await t.call('POST', '/parse', { text: 'Suresh ne 5000 diye, hotel mein 1800 kharcha, Kishore ko 15000 udhar diye' })).body;
    assert.equal(parsed.items.length, 3);
    assert.deepEqual(parsed.items.map((i) => i.kind), ['receive', 'expense', 'lend']);
    assert.equal(parsed.items[0].loan_id, loan.id);
    assert.equal(parsed.items[2].new_person_name, 'Kishore');

    const drafts = parsed.items.map((i) => ({ kind: i.kind, amount: i.amount, date: i.date, person_id: i.person_id, new_person_name: i.new_person_name, loan_id: i.loan_id, category: i.category, terms: { rate_percent: 2, rate_period: 'month' } }));
    const done = await t.call('POST', '/quick/commit', { text: 'x', items: drafts });
    assert.equal(done.status, 201);
    assert.equal(done.body.results.length, 3);

    const after = (await t.call('GET', `/loans/${loan.id}`)).body;
    assert.equal(after.summary.principal, R(45000));
    const people = (await t.call('GET', '/people')).body;
    const kishore = people.find((p) => p.name === 'Kishore');
    assert.ok(kishore);
    assert.equal(kishore.lent, R(15000));
    const exp = (await t.call('GET', '/entries?kind=expense')).body;
    assert.equal(exp[0].category, 'Hotel & Eating out');

    // One bad item rolls back the whole batch.
    const before = (await t.call('GET', '/entries?kind=expense')).body.length;
    const bad = await t.call('POST', '/quick/commit', { items: [
      { kind: 'expense', amount: R(10), date: '2025-03-10', category: 'Other' },
      { kind: 'receive', amount: R(10), date: '2025-03-10', loan_id: 9999 },
    ] });
    assert.equal(bad.status, 400);
    assert.equal((await t.call('GET', '/entries?kind=expense')).body.length, before);
    assert.equal((await t.call('POST', '/parse', { text: '   ' })).status, 400);
  } finally { await t.close(); }
});

test('recalculating a closed loan keeps its charges, up to the day it was closed', async () => {
  const t = await boot('2025-03-10');
  try {
    t.setToken((await t.call('POST', '/auth/setup', { pin: '654321' })).body.token);
    const person = (await t.call('POST', '/people', { name: 'Test Borrower' })).body;
    const { id } = (await t.call('POST', '/loans', {
      person_id: person.id, direction: 'lent', start_date: '2025-01-05', amount: R(100000), rate_percent: 3,
      expected_monthly: R(3000), penalty_type: 'fixed', penalty_value: R(200), grace_days: 5,
    })).body;
    const get = async () => (await t.call('GET', `/loans/${id}`)).body;
    const recalculate = async () => (await t.call('POST', `/loans/${id}/recalculate`)).body;
    const closed = (await t.call('PATCH', `/loans/${id}`, { status: 'closed' })).body;
    assert.equal(closed.closed_on, '2025-03-10');
    assert.equal(closed.summary.interestDue, R(6000));
    assert.equal(closed.summary.penaltyDue, R(400));

    // Months later: nothing is lost, and nothing is charged for the time after closing.
    t.clock.today = '2025-08-20';
    assert.deepEqual((await recalculate()).summary, closed.summary);
    assert.deepEqual((await get()).summary, closed.summary); // and it stays that way when opened again

    // An edited charge is still reset by Recalculate, as on an active loan.
    const interest = closed.rows.find((r) => r.kind === 'interest');
    await t.call('PATCH', `/entries/${(await get()).rows.find((r) => r.kind === 'interest').id}`, { amount: R(1) });
    assert.equal((await get()).summary.interestDue, R(3001));
    assert.equal((await recalculate()).rows.find((r) => r.kind === 'interest').amount, interest.amount);

    // Saving terms on a closed loan does not move its closing day; reopening clears it.
    assert.equal((await t.call('PATCH', `/loans/${id}`, { notes: 'x' })).body.closed_on, '2025-03-10');
    assert.equal((await t.call('PATCH', `/loans/${id}`, { status: 'active' })).body.closed_on, null);

    // A closed loan with no known closing day (an old backup) is left exactly as it is.
    await t.call('PATCH', `/loans/${id}`, { status: 'closed' });
    await t.db.run('UPDATE khaata.loans SET closed_on = NULL WHERE id = ?', id);
    const before = await get();
    assert.deepEqual((await recalculate()).summary, before.summary);
  } finally { await t.close(); }
});
