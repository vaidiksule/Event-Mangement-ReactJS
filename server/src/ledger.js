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

/** Today's date in India, wherever the server happens to be (Vercel runs on UTC). */
export function todayStr(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: process.env.APP_TZ || 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export const getLoan = (db, id) => db.get('SELECT * FROM khaata.loans WHERE id = ?', id ?? null);
export const loanEntries = (db, loanId) => db.all('SELECT * FROM khaata.entries WHERE loan_id = ? ORDER BY date, id', loanId);

/** Entries of every loan in one query: Map(loan id -> entries). */
export async function entriesByLoan(db) {
  const map = new Map();
  for (const e of await db.all('SELECT * FROM khaata.entries WHERE loan_id IS NOT NULL ORDER BY date, id')) {
    if (!map.has(e.loan_id)) map.set(e.loan_id, []);
    map.get(e.loan_id).push(e);
  }
  return map;
}

export const insertEntry = (db, e) =>
  db.insert(
    `INSERT INTO khaata.entries(loan_id, person_id, date, kind, amount, category, note, source, period_key, system, locked)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    e.loan_id ?? null, e.person_id ?? null, e.date, e.kind, e.amount, e.category ?? null, e.note ?? null,
    e.source ?? 'manual', e.period_key ?? null, !!e.system, !!e.locked,
  );

/**
 * What has to change so a loan's automatic charges match its terms and entries.
 * A closed loan is settled history: only an explicit recalculation touches it.
 */
function planSync(loan, all, asOf, { recalculate = false } = {}) {
  if (loan.status === 'closed' && !recalculate) return { insert: [], update: [], remove: [] };
  const base = all.filter((e) => !(e.system && !e.locked));
  const wanted = computeClose(loan, base, asOf);
  const current = all.filter((e) => e.system && !e.locked && !e.voided);
  const keyOf = (e) => `${e.kind}:${e.period_key}`;
  const currentByKey = new Map(current.map((e) => [keyOf(e), e]));
  const wantedKeys = new Set(wanted.map(keyOf));
  const plan = { insert: [], update: [], remove: current.filter((e) => !wantedKeys.has(keyOf(e))) };
  for (const w of wanted) {
    const have = currentByKey.get(keyOf(w));
    if (!have) plan.insert.push(w);
    else if (have.amount !== w.amount || have.date !== w.date) plan.update.push({ id: have.id, amount: w.amount, date: w.date });
  }
  return plan;
}
const nothingToDo = (p) => !p.insert.length && !p.update.length && !p.remove.length;

/**
 * Bring a loan's automatic interest / penalty entries in line with its terms and entries.
 * Charges the user edited or removed (locked) are left alone; the rest are recomputed, so a
 * back-dated payment correctly changes later charges. Safe to call as often as you like.
 * With `recalculate`, edited and removed charges are unlocked first and computed again too.
 */
export async function syncLoan(db, loanId, asOf = todayStr(), { recalculate = false } = {}) {
  await tx(db, async (t) => {
    // The row lock makes two devices opening the same loan take turns, so nothing is charged twice.
    const loan = await t.get('SELECT * FROM khaata.loans WHERE id = ? FOR UPDATE', loanId);
    if (!loan) return;
    const closed = loan.status === 'closed';
    if (recalculate) {
      if (closed && !loan.closed_on) return; // no closing day to charge up to, so keep what is there
      await t.run('UPDATE khaata.entries SET locked = false WHERE loan_id = ? AND system', loanId);
    }
    const plan = planSync(loan, await loanEntries(t, loanId), asOf, { recalculate });
    for (const e of plan.remove) await t.run('UPDATE khaata.entries SET voided = true, updated_at = now() WHERE id = ?', e.id);
    for (const e of plan.update) await t.run('UPDATE khaata.entries SET amount = ?, date = ?, updated_at = now() WHERE id = ?', e.amount, e.date, e.id);
    for (const e of plan.insert) await insertEntry(t, e);
    if (recalculate && closed) await freezeHistory(t, loanId);
  });
}

/** Checks every active loan with two queries, and only opens a transaction for the ones that need a change. */
export async function syncAll(db, asOf = todayStr()) {
  const [loans, entries] = await Promise.all([db.all("SELECT * FROM khaata.loans WHERE status = 'active'"), entriesByLoan(db)]);
  for (const loan of loans) {
    if (!nothingToDo(planSync(loan, entries.get(loan.id) ?? [], asOf))) await syncLoan(db, loan.id, asOf);
  }
  return loans.length;
}

/** Freeze existing automatic charges so that changing a loan's terms only affects future cycles. */
export const freezeHistory = (db, loanId) =>
  db.run('UPDATE khaata.entries SET locked = true WHERE loan_id = ? AND system AND NOT voided', loanId);

/** Loans with their person and current totals. `where` filters the loans, e.g. 'person_id = ?'. */
export async function loansWithSummary(db, today = todayStr(), where = 'true', ...args) {
  const [loans, everyone, entries] = await Promise.all([
    db.all(`SELECT * FROM khaata.loans WHERE ${where} ORDER BY status, start_date DESC, id`, ...args),
    db.all('SELECT id, name, phone FROM khaata.people'),
    entriesByLoan(db),
  ]);
  const people = new Map(everyone.map((p) => [p.id, p]));
  return loans.map((loan) => {
    const { rows, ...summary } = summarize(loan, entries.get(loan.id) ?? [], today);
    return { ...loan, person: people.get(loan.person_id), summary };
  });
}

export async function loanDetail(db, loan, today = todayStr()) {
  const [person, entries] = await Promise.all([
    db.get('SELECT id, name, phone, notes FROM khaata.people WHERE id = ?', loan.person_id),
    loanEntries(db, loan.id),
  ]);
  const { rows, ...summary } = summarize(loan, entries, today);
  return { ...loan, person, summary, rows };
}

export const getCategories = (db) => getSetting(db, 'categories', DEFAULT_CATEGORIES);

/** Everything the dashboard needs, computed from the ledger. */
export async function dashboard(db, month, today = todayStr()) {
  const [loans, entries, everyone, household] = await Promise.all([
    db.all('SELECT * FROM khaata.loans ORDER BY id'),
    entriesByLoan(db),
    db.all('SELECT id, name FROM khaata.people'),
    db.all("SELECT * FROM khaata.entries WHERE NOT voided AND kind IN ('expense','income')"),
  ]);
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
  const people = new Map(everyone.map((p) => [p.id, p.name]));

  for (const loan of loans) {
    const { state, rows } = replay(loan, entries.get(loan.id) ?? []);
    const s = summarize(loan, entries.get(loan.id) ?? [], today);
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
  for (const e of household) {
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

