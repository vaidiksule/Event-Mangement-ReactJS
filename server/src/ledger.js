import { getSetting, tx } from './db.js';
import { computeClose, summarize, replay, addMonths } from './engine.js';

export const DEFAULT_CATEGORIES = [
  'Food & Groceries',
  'Hotel & Eating out',
  'Bills & Utilities',
  'Travel & Fuel',
  'Medical',
  'Family & Household',
  'Education',
  'Gifts & Functions',
  'Shopping',
  'Other',
];

export function todayStr(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export const getLoan = (db, id) => db.prepare('SELECT * FROM loans WHERE id = ?').get(id ?? null);
export const loanEntries = (db, loanId) => db.prepare('SELECT * FROM entries WHERE loan_id = ? ORDER BY date, id').all(loanId);

const insertEntry = (db, e) =>
  db
    .prepare(
      `INSERT INTO entries(loan_id, person_id, date, kind, amount, category, note, source, period_key, system, locked)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      e.loan_id ?? null,
      e.person_id ?? null,
      e.date,
      e.kind,
      e.amount,
      e.category ?? null,
      e.note ?? null,
      e.source ?? 'manual',
      e.period_key ?? null,
      e.system ? 1 : 0,
      e.locked ? 1 : 0,
    ).lastInsertRowid;

export { insertEntry };

/**
 * Bring a loan's automatic interest / penalty entries in line with its terms and entries.
 * Charges the user edited or removed (locked) are left alone; the rest are recomputed, so a
 * back-dated payment correctly changes later charges. Safe to call as often as you like.
 */
export function syncLoan(db, loanId, asOf = todayStr()) {
  const loan = getLoan(db, loanId);
  if (!loan) return;
  tx(db, () => {
    const all = loanEntries(db, loanId);
    const base = all.filter((e) => !(e.system && !e.locked));
    const wanted = loan.status === 'closed' ? [] : computeClose(loan, base, asOf);
    const current = all.filter((e) => e.system && !e.locked && !e.voided);
    const keyOf = (e) => `${e.kind}:${e.period_key}`;
    const currentByKey = new Map(current.map((e) => [keyOf(e), e]));
    const wantedKeys = new Set(wanted.map(keyOf));

    for (const w of wanted) {
      const have = currentByKey.get(keyOf(w));
      if (!have) {
        insertEntry(db, w);
      } else if (have.amount !== w.amount || have.date !== w.date) {
        db.prepare("UPDATE entries SET amount = ?, date = ?, updated_at = datetime('now') WHERE id = ?").run(w.amount, w.date, have.id);
      }
    }
    for (const e of current) {
      if (!wantedKeys.has(keyOf(e))) db.prepare("UPDATE entries SET voided = 1, updated_at = datetime('now') WHERE id = ?").run(e.id);
    }
  });
}

export function syncAll(db, asOf = todayStr()) {
  const loans = db.prepare("SELECT id FROM loans WHERE status = 'active'").all();
  for (const { id } of loans) syncLoan(db, id, asOf);
  return loans.length;
}

/** Freeze existing automatic charges so that changing a loan's terms only affects future cycles. */
export function freezeHistory(db, loanId) {
  db.prepare("UPDATE entries SET locked = 1 WHERE loan_id = ? AND system = 1 AND voided = 0").run(loanId);
}

export function loanWithSummary(db, loan, today = todayStr()) {
  const person = db.prepare('SELECT id, name, phone FROM people WHERE id = ?').get(loan.person_id);
  const summary = summarize(loan, loanEntries(db, loan.id), today);
  const { rows, ...rest } = summary;
  return { ...loan, person, summary: rest };
}

export function loanDetail(db, loan, today = todayStr()) {
  const person = db.prepare('SELECT id, name, phone, notes FROM people WHERE id = ?').get(loan.person_id);
  const summary = summarize(loan, loanEntries(db, loan.id), today);
  const { rows, ...rest } = summary;
  return { ...loan, person, summary: rest, rows };
}

export function getCategories(db) {
  return getSetting(db, 'categories', DEFAULT_CATEGORIES);
}

/** Everything the dashboard needs, computed from the ledger. */
export function dashboard(db, month, today = todayStr()) {
  const loans = db.prepare("SELECT * FROM loans").all();
  const byMonth = new Map(); // 'YYYY-MM' -> bucket
  const bucket = (m) => {
    if (!byMonth.has(m)) {
      byMonth.set(m, {
        month: m, in: 0, out: 0, expenses: 0, income: 0,
        interestReceived: 0, penaltyReceived: 0, principalReturned: 0,
        lentOut: 0, borrowedIn: 0, repaid: 0, interestCharged: 0,
      });
    }
    return byMonth.get(m);
  };

  const totals = {
    lentPrincipal: 0, lentInterestDue: 0, lentPenaltyDue: 0, lentTotal: 0,
    borrowedPrincipal: 0, borrowedDues: 0, borrowedTotal: 0,
    overdueCount: 0, activeLentCount: 0,
  };
  const overdue = [];
  const upcoming = [];
  const people = new Map(db.prepare('SELECT id, name FROM people').all().map((p) => [p.id, p.name]));

  for (const loan of loans) {
    const { state, rows } = replay(loan, loanEntries(db, loan.id));
    const s = summarize(loan, loanEntries(db, loan.id), today);
    const lent = loan.direction === 'lent';
    if (loan.status === 'active' && !s.settled) {
      if (lent) {
        totals.lentPrincipal += state.principal;
        totals.lentInterestDue += state.interestDue;
        totals.lentPenaltyDue += state.penaltyDue;
        totals.lentTotal += s.totalOwed;
        totals.activeLentCount += 1;
        if (s.overdue) {
          totals.overdueCount += 1;
          overdue.push({ loan_id: loan.id, person: people.get(loan.person_id), dues: s.dues, lastPaymentDate: s.lastPaymentDate });
        }
      } else {
        totals.borrowedPrincipal += state.principal;
        totals.borrowedDues += state.interestDue + state.penaltyDue;
        totals.borrowedTotal += s.totalOwed;
      }
      if (s.nextDueDate) upcoming.push({ loan_id: loan.id, person: people.get(loan.person_id), direction: loan.direction, date: s.nextDueDate });
    }
    for (const r of rows) {
      const b = bucket(r.date.slice(0, 7));
      if (r.kind === 'interest' && lent) b.interestCharged += r.amount;
      if (r.kind === 'disbursement') {
        if (lent) { b.out += r.amount; b.lentOut += r.amount; } else { b.in += r.amount; b.borrowedIn += r.amount; }
      } else if (r.kind === 'payment') {
        if (lent) {
          b.in += r.amount;
          b.interestReceived += r.alloc.interest;
          b.penaltyReceived += r.alloc.penalty;
          b.principalReturned += r.alloc.principal;
        } else {
          b.out += r.amount;
          b.repaid += r.amount;
        }
      }
    }
  }

  const cats = new Map();
  for (const e of db.prepare("SELECT * FROM entries WHERE voided = 0 AND kind IN ('expense','income')").all()) {
    const b = bucket(e.date.slice(0, 7));
    if (e.kind === 'expense') {
      b.out += e.amount;
      b.expenses += e.amount;
      if (e.date.slice(0, 7) === month) cats.set(e.category || 'Other', (cats.get(e.category || 'Other') || 0) + e.amount);
    } else {
      b.in += e.amount;
      b.income += e.amount;
    }
  }

  const trend = [];
  for (let i = 5; i >= 0; i--) trend.push(bucket(addMonths(`${month}-01`, -i, 1).slice(0, 7)));

  overdue.sort((a, b) => b.dues - a.dues);
  upcoming.sort((a, b) => (a.date < b.date ? -1 : 1));
  return {
    today,
    month,
    totals,
    thisMonth: bucket(month),
    byCategory: [...cats.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
    trend,
    overdue: overdue.slice(0, 8),
    upcoming: upcoming.slice(0, 6),
  };
}

