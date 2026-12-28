import test from 'node:test';
import assert from 'node:assert/strict';
import { addMonths, addDays, computeClose, replay, summarize, monthStatement, parseAllocation, totalOwed } from '../src/engine.js';

const R = (n) => n * 100; // rupees -> paise

const baseLoan = (over = {}) => ({
  id: 1, person_id: 1, direction: 'lent', start_date: '2025-01-05',
  rate_percent: 3, rate_period: 'month', interest_type: 'simple',
  expected_monthly: null, penalty_type: 'none', penalty_value: 0,
  allocation: 'penalty,interest,principal', grace_days: 0, status: 'active', ...over,
});

let nextId = 1;
const entry = (date, kind, rupees, extra = {}) => ({ id: nextId++, loan_id: 1, date, kind, amount: R(rupees), ...extra });

test('date helpers clamp to month length and keep the anchor day', () => {
  assert.equal(addMonths('2025-01-31', 1, 31), '2025-02-28');
  assert.equal(addMonths('2025-01-31', 2, 31), '2025-03-31');
  assert.equal(addMonths('2024-01-31', 1, 31), '2024-02-29');
  assert.equal(addMonths('2025-11-15', 3), '2026-02-15');
  assert.equal(addDays('2025-12-31', 1), '2026-01-01');
});

test('allocation order is parsed and completed', () => {
  assert.deepEqual(parseAllocation('interest,principal'), ['interest', 'principal', 'penalty']);
  assert.deepEqual(parseAllocation('garbage'), ['penalty', 'interest', 'principal']);
});

test('simple interest: 3% per month on 100000 charges 3000 each cycle', () => {
  const loan = baseLoan();
  const es = [entry('2025-01-05', 'disbursement', 100000)];
  const created = computeClose(loan, es, '2025-04-05');
  assert.equal(created.length, 3);
  assert.deepEqual(created.map((c) => c.amount), [R(3000), R(3000), R(3000)]);
  assert.deepEqual(created.map((c) => c.date), ['2025-02-05', '2025-03-05', '2025-04-05']);
});

test('close is idempotent', () => {
  const loan = baseLoan();
  const es = [entry('2025-01-05', 'disbursement', 100000)];
  const first = computeClose(loan, es, '2025-04-05').map((c, i) => ({ ...c, id: 100 + i }));
  const second = computeClose(loan, [...es, ...first], '2025-04-05');
  assert.equal(second.length, 0);
});

test('yearly rate is divided by twelve', () => {
  const loan = baseLoan({ rate_percent: 12, rate_period: 'year' });
  const created = computeClose(loan, [entry('2025-01-05', 'disbursement', 100000)], '2025-02-05');
  assert.equal(created[0].amount, R(1000));
});

test('payment goes to interest before principal by default and a part payment carries forward', () => {
  const loan = baseLoan();
  const es = [entry('2025-01-05', 'disbursement', 100000)];
  const sys = computeClose(loan, es, '2025-02-05').map((c, i) => ({ ...c, id: 50 + i }));
  const all = [...es, ...sys, entry('2025-02-10', 'payment', 2000)];
  const s = summarize(loan, all, '2025-02-11');
  assert.equal(s.interestDue, R(1000)); // 3000 charged, 2000 paid, 1000 carried forward
  assert.equal(s.principal, R(100000));
  assert.equal(s.overdue, true);
});

test('simple interest does not charge interest on unpaid interest, compound does', () => {
  const es = [entry('2025-01-05', 'disbursement', 100000)];
  const simple = baseLoan();
  const simpleSys = computeClose(simple, es, '2025-03-05');
  assert.deepEqual(simpleSys.map((c) => c.amount), [R(3000), R(3000)]);

  const comp = baseLoan({ interest_type: 'compound' });
  const compSys = computeClose(comp, es, '2025-03-05');
  assert.deepEqual(compSys.map((c) => c.amount), [R(3000), R(3090)]);
});

test("'start' basis charges a full cycle on the balance at the start of the cycle", () => {
  const loan = baseLoan({ allocation: 'principal,interest,penalty' });
  const es = [entry('2025-01-05', 'disbursement', 100000), entry('2025-01-20', 'payment', 50000)];
  const created = computeClose(loan, es, '2025-03-05');
  assert.equal(created[0].amount, R(3000)); // mid-cycle repayment not yet reflected
  assert.equal(created[1].amount, R(1500)); // next cycle starts from 50000
});

test("'daily' basis pro-rates a mid-cycle repayment", () => {
  const loan = baseLoan({ interest_basis: 'daily', allocation: 'principal,interest,penalty' });
  const es = [entry('2025-01-05', 'disbursement', 100000), entry('2025-01-20', 'payment', 50000)];
  const created = computeClose(loan, es, '2025-02-05');
  // 15 days at 100000 + 16 days at 50000 over 31 days
  const expected = Math.round(((100000 * 15 + 50000 * 16) / 31) * 100 * 0.03);
  assert.equal(created[0].amount, expected);
});

test('fixed penalty applies when less than the agreed monthly amount is paid', () => {
  const loan = baseLoan({ expected_monthly: R(3000), penalty_type: 'fixed', penalty_value: R(200) });
  const es = [entry('2025-01-05', 'disbursement', 100000), entry('2025-01-25', 'payment', 2500)];
  const created = computeClose(loan, es, '2025-02-05');
  assert.equal(created.length, 2);
  assert.equal(created[0].kind, 'interest');
  assert.equal(created[1].kind, 'penalty');
  assert.equal(created[1].amount, R(200));
});

test('percent penalty is a percentage of the shortfall; full payment means no penalty', () => {
  const loan = baseLoan({ expected_monthly: R(3000), penalty_type: 'percent', penalty_value: 10 });
  const short = computeClose(loan, [entry('2025-01-05', 'disbursement', 100000), entry('2025-01-25', 'payment', 2000)], '2025-02-05');
  assert.equal(short.find((c) => c.kind === 'penalty').amount, R(100)); // 10% of 1000
  const full = computeClose(loan, [entry('2025-01-05', 'disbursement', 100000), entry('2025-01-25', 'payment', 3000)], '2025-02-05');
  assert.equal(full.find((c) => c.kind === 'penalty'), undefined);
});

test('grace days delay the penalty and count late payments', () => {
  const loan = baseLoan({ expected_monthly: R(3000), penalty_type: 'fixed', penalty_value: R(200), grace_days: 5 });
  const es = [entry('2025-01-05', 'disbursement', 100000)];
  assert.equal(computeClose(loan, es, '2025-02-07').filter((c) => c.kind === 'penalty').length, 0);
  const paidLate = [...es, entry('2025-02-08', 'payment', 3000)];
  assert.equal(computeClose(loan, paidLate, '2025-02-12').filter((c) => c.kind === 'penalty').length, 0);
  assert.equal(computeClose(loan, es, '2025-02-12').filter((c) => c.kind === 'penalty').length, 1);
});

test('manual penalty type never auto-posts a penalty', () => {
  const loan = baseLoan({ expected_monthly: R(3000), penalty_type: 'manual' });
  const created = computeClose(loan, [entry('2025-01-05', 'disbursement', 100000)], '2025-03-05');
  assert.equal(created.filter((c) => c.kind === 'penalty').length, 0);
});

test('a fully repaid loan stops accruing and gets no penalty', () => {
  const loan = baseLoan({ expected_monthly: R(3000), penalty_type: 'fixed', penalty_value: R(200) });
  const es = [entry('2025-01-05', 'disbursement', 100000), entry('2025-02-05', 'payment', 103000)];
  const created = computeClose(loan, es, '2025-05-05');
  assert.equal(created.filter((c) => c.kind === 'penalty').length, 0);
  assert.equal(created.filter((c) => c.kind === 'interest').length, 1); // only the first cycle
});

test('overpayment becomes credit and absorbs the next charge', () => {
  const loan = baseLoan();
  const es = [entry('2025-01-05', 'disbursement', 10000), entry('2025-01-06', 'payment', 10500)];
  const { state } = replay(loan, es);
  assert.equal(state.credit, R(500));
  assert.equal(totalOwed(state), -R(500));
  const withInterest = [...es, entry('2025-02-05', 'interest', 300, { system: 1, period_key: '2025-02' })];
  assert.equal(replay(loan, withInterest).state.credit, R(200));
});

test('waiver clears due amounts without being cash', () => {
  const loan = baseLoan();
  const es = [
    entry('2025-01-05', 'disbursement', 100000),
    entry('2025-02-05', 'interest', 3000, { system: 1, period_key: '2025-02' }),
    entry('2025-02-06', 'waiver', 3000),
  ];
  assert.equal(summarize(loan, es, '2025-02-07').interestDue, 0);
});

test('month statement balances opening + charges - receipts = closing', () => {
  const loan = baseLoan();
  const es = [entry('2025-01-05', 'disbursement', 100000)];
  const sys = computeClose(loan, es, '2025-03-05').map((c, i) => ({ ...c, id: 70 + i }));
  const all = [...es, ...sys, entry('2025-02-20', 'payment', 1000)];
  const m = monthStatement(loan, all, '2025-02');
  assert.equal(m.opening, R(100000));
  assert.equal(m.interest, R(3000));
  assert.equal(m.paid, R(1000));
  assert.equal(m.closing, m.opening + m.interest + m.penalty - m.paid);
});

test('voided entries are ignored', () => {
  const loan = baseLoan();
  const es = [entry('2025-01-05', 'disbursement', 100000), entry('2025-01-06', 'payment', 5000, { voided: 1 })];
  assert.equal(replay(loan, es).state.principal, R(100000));
});

test('a payment in the grace days counts for one month only', () => {
  const loan = baseLoan({ expected_monthly: R(3000), penalty_type: 'fixed', penalty_value: R(200), grace_days: 5 });
  const lent = entry('2025-01-05', 'disbursement', 100000);
  const penalties = (...payments) => computeClose(loan, [lent, ...payments], '2025-03-10').filter((c) => c.kind === 'penalty').map((c) => c.period_key);

  // 3000 on 8 Feb settles the month that ended on 5 Feb, so the month ending 5 Mar was missed.
  assert.deepEqual(penalties(entry('2025-02-08', 'payment', 3000)), ['2025-03']);
  // What is left after settling the earlier month counts for the new one.
  assert.deepEqual(penalties(entry('2025-02-08', 'payment', 6000)), []);
  assert.deepEqual(penalties(entry('2025-02-08', 'payment', 4000), entry('2025-02-25', 'payment', 2000)), []);
  // The earlier month was already paid in full, so all of it counts for the new month.
  assert.deepEqual(penalties(entry('2025-01-25', 'payment', 3000), entry('2025-02-08', 'payment', 3000)), []);
});

test('grace-day payments are shared out the same way when earlier penalties already exist', () => {
  const loan = baseLoan({ expected_monthly: R(3000), penalty_type: 'percent', penalty_value: 10, grace_days: 5 });
  const es = [entry('2025-01-05', 'disbursement', 100000), entry('2025-02-08', 'payment', 2000)];
  const first = computeClose(loan, es, '2025-02-10').map((c, i) => ({ ...c, id: 500 + i }));
  assert.equal(first.find((c) => c.kind === 'penalty').amount, R(100)); // 10% of the 1000 still short
  const next = computeClose(loan, [...es, ...first], '2025-03-10');
  assert.equal(next.find((c) => c.kind === 'penalty').amount, R(300)); // nothing left over for the second month
});
