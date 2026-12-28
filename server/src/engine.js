// Sule Khaata - ledger engine.
//
// Pure functions, no database access. All money is integer paise (1 rupee = 100 paise).
// All dates are 'YYYY-MM-DD' strings so time zones can never shift a day.
//
// Model (see docs/DESIGN.md):
//   * A loan is a stream of entries: disbursement, interest, penalty, payment, waiver.
//   * Balances are never stored. They are replayed from the entries every time.
//   * Interest and penalty are posted by `computeClose` on each monthly anniversary
//     of the loan's start date, based on that loan's own terms.

export const KIND_ORDER = { disbursement: 0, interest: 1, penalty: 2, payment: 3, waiver: 3 };
export const LOAN_KINDS = Object.keys(KIND_ORDER);

// ---------- dates ----------

const pad = (n) => String(n).padStart(2, '0');

export function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return { y, m, d };
}

export function formatDate({ y, m, d }) {
  return `${y}-${pad(m)}-${pad(d)}`;
}

export function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Add n months, keeping `anchorDay` where the month is long enough (31st -> 28th in Feb). */
export function addMonths(s, n, anchorDay) {
  const { y, m, d } = parseDate(s);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return formatDate({ y: ny, m: nm, d: Math.min(anchorDay ?? d, daysInMonth(ny, nm)) });
}

export function addDays(s, n) {
  const { y, m, d } = parseDate(s);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return formatDate({ y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() });
}

export function monthBounds(month) {
  const [y, m] = month.split('-').map(Number);
  return { first: `${month}-01`, last: `${month}-${pad(daysInMonth(y, m))}` };
}

// ---------- terms ----------

export function monthlyRate(loan) {
  const r = Number(loan.rate_percent) || 0;
  return loan.rate_period === 'year' ? r / 1200 : r / 100;
}

const BUCKETS = ['penalty', 'interest', 'principal'];

export function parseAllocation(text) {
  const parts = String(text || '')
    .split(',')
    .map((x) => x.trim())
    .filter((x) => BUCKETS.includes(x));
  const rest = BUCKETS.filter((b) => !parts.includes(b));
  return [...new Set(parts), ...rest];
}

// ---------- replay ----------

export function sortEntries(entries) {
  return [...entries].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    const ka = KIND_ORDER[a.kind] ?? 9;
    const kb = KIND_ORDER[b.kind] ?? 9;
    if (ka !== kb) return ka - kb;
    return (a.id ?? 0) - (b.id ?? 0);
  });
}

const BUCKET_KEY = { penalty: 'penaltyDue', interest: 'interestDue', principal: 'principal' };

function applyPayment(state, amount, order) {
  const alloc = { penalty: 0, interest: 0, principal: 0, credit: 0 };
  let rest = amount;
  for (const b of order) {
    const take = Math.min(rest, state[BUCKET_KEY[b]]);
    state[BUCKET_KEY[b]] -= take;
    alloc[b] += take;
    rest -= take;
  }
  if (rest > 0) {
    state.credit += rest;
    alloc.credit = rest;
  }
  return alloc;
}

function applyCredit(state, order) {
  if (state.credit > 0) {
    const c = state.credit;
    state.credit = 0;
    applyPayment(state, c, order);
  }
}

export function daysBetween(a, b) {
  const pa = parseDate(a);
  const pb = parseDate(b);
  return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / 86400000);
}

export function totalOwed(s) {
  return s.principal + s.interestDue + s.penaltyDue - s.credit;
}

/**
 * Replay a loan's entries in date order.
 * Returns the final state plus one row per entry with its allocation and running balance.
 */
export function replay(loan, entries) {
  const order = parseAllocation(loan.allocation);
  const state = { principal: 0, interestDue: 0, penaltyDue: 0, credit: 0 };
  const rows = [];
  for (const e of sortEntries(entries.filter((x) => !x.voided && x.kind in KIND_ORDER))) {
    let alloc = null;
    if (e.kind === 'disbursement') {
      state.principal += e.amount;
    } else if (e.kind === 'interest') {
      state.interestDue += e.amount;
      applyCredit(state, order);
    } else if (e.kind === 'penalty') {
      state.penaltyDue += e.amount;
      applyCredit(state, order);
    } else {
      alloc = applyPayment(state, e.amount, order);
    }
    rows.push({ ...e, alloc, after: { ...state }, balance: totalOwed(state) });
  }
  return { state, rows };
}

// ---------- monthly close ----------

/**
 * The amount interest is charged on for one cycle.
 *  'start' (default): the principal outstanding at the start of the cycle - what a paper register
 *                     usually does: a full month's interest on the balance at the start of the month.
 *  'daily':           the average principal over the cycle, so a mid-cycle repayment or top-up is
 *                     pro-rated by days.
 * For 'compound' loans the unpaid interest at the start of the cycle is added on top.
 */
export function interestBasis(loan, entries, start, end) {
  const st = replay(loan, entries.filter((x) => x.date <= start)).state;
  const extra = loan.interest_type === 'compound' ? st.interestDue : 0;
  if (loan.interest_basis !== 'daily') return st.principal + extra;

  const total = daysBetween(start, end);
  const dates = [...new Set(entries.filter((x) => x.date > start && x.date < end).map((x) => x.date))].sort();
  let weighted = 0;
  let prev = start;
  let principal = st.principal;
  for (const d of dates) {
    weighted += principal * daysBetween(prev, d);
    principal = replay(loan, entries.filter((x) => x.date <= d)).state.principal;
    prev = d;
  }
  weighted += principal * daysBetween(prev, end);
  return weighted / total + extra;
}

/**
 * Work out which interest / penalty entries are missing up to `asOf` and return them.
 * Idempotent: entries that already exist for a period (system entries, even voided-then-recreated
 * ones that are still live) are never duplicated.
 *
 * Cycle k runs from start+k months to start+(k+1) months. At the end of the cycle:
 *   interest = outstanding principal at the start of the cycle x monthly rate
 *              (plus unpaid interest if the loan is 'compound').
 *   penalty  = (agreed monthly amount - paid during the cycle) when that is positive,
 *              as a fixed amount or a percentage of the shortfall, after any grace days.
 *              A payment in the grace days first makes up what the finished cycle was short of;
 *              only the rest counts for the next cycle, so no rupee is counted twice.
 *
 * A closed loan is charged up to the day it was closed, and not at all if that day is unknown.
 */
export function computeClose(loan, entries, asOf) {
  if (loan.status === 'closed') {
    if (!loan.closed_on) return [];
    if (loan.closed_on < asOf) asOf = loan.closed_on;
  }
  const live = entries.filter((e) => !e.voided);
  if (!live.some((e) => e.kind === 'disbursement')) return [];

  // Charges the user deliberately removed stay removed (they are kept as voided + locked).
  const suppressed = new Set(entries.filter((e) => e.system && e.voided && e.locked).map((e) => `${e.kind}:${e.period_key}`));
  const working = [...live];
  const created = [];
  const anchor = parseDate(loan.start_date).d;
  const rate = monthlyRate(loan);
  const grace = Math.max(0, Number(loan.grace_days) || 0);
  const wantsPenalty = loan.penalty_type === 'fixed' || loan.penalty_type === 'percent';
  const payments = sortEntries(live.filter((e) => e.kind === 'payment'));
  const usedInGrace = new Map(); // payment -> paise already counted for an earlier cycle
  let tempId = 1e12;

  const push = (e) => {
    const entry = { id: tempId++, loan_id: loan.id, person_id: loan.person_id, system: 1, source: 'system', ...e };
    working.push(entry);
    created.push(entry);
    return entry;
  };
  const find = (kind, key) => working.find((x) => x.system && x.kind === kind && x.period_key === key);

  for (let k = 0; k < 1200; k++) {
    const start = addMonths(loan.start_date, k, anchor);
    const end = addMonths(loan.start_date, k + 1, anchor);
    if (end > asOf) break;
    const key = end.slice(0, 7);

    let interest = find('interest', key);
    if (!interest && rate > 0 && !suppressed.has(`interest:${key}`)) {
      const basis = interestBasis(loan, working, start, end);
      const amount = Math.round(basis * rate);
      if (amount > 0) {
        interest = push({ date: end, kind: 'interest', amount, period_key: key, note: `Interest for cycle ending ${end}` });
      }
    }

    const penaltyDate = addDays(end, grace);
    if (!wantsPenalty || penaltyDate > asOf) continue;
    // Worked out even when this cycle's penalty already exists, because it decides what is left for the next one.
    const expected = loan.expected_monthly ?? (interest ? interest.amount : 0);
    let paid = 0;
    for (const p of payments) {
      if (p.date <= start || p.date > penaltyDate) continue;
      const left = p.amount - (usedInGrace.get(p) ?? 0);
      if (p.date <= end) {
        paid += left;
      } else {
        const take = Math.min(left, Math.max(0, expected - paid));
        paid += take;
        usedInGrace.set(p, (usedInGrace.get(p) ?? 0) + take);
      }
    }
    if (!find('penalty', key) && !suppressed.has(`penalty:${key}`)) {
      const shortfall = Math.max(0, expected - paid);
      const owedAtEnd = totalOwed(replay(loan, working.filter((x) => x.date <= penaltyDate)).state);
      if (shortfall > 0 && owedAtEnd > 0) {
        const value = Number(loan.penalty_value) || 0;
        const amount = loan.penalty_type === 'fixed' ? Math.round(value) : Math.round((shortfall * value) / 100);
        if (amount > 0) {
          push({
            date: end,
            kind: 'penalty',
            amount,
            period_key: key,
            note: `Shortfall of Rs ${(shortfall / 100).toFixed(2)} in cycle ending ${end}`,
          });
        }
      }
    }
  }
  return created.map(({ id, ...rest }) => rest);
}

// ---------- summaries ----------

export function nextDueDate(loan, today) {
  const anchor = parseDate(loan.start_date).d;
  for (let k = 1; k < 1200; k++) {
    const d = addMonths(loan.start_date, k, anchor);
    if (d > today) return d;
  }
  return null;
}

export function summarize(loan, entries, today) {
  const { state, rows } = replay(loan, entries);
  const payments = rows.filter((r) => r.kind === 'payment');
  const owed = totalOwed(state);
  const settled = rows.length > 0 && owed <= 0;
  return {
    principal: state.principal,
    interestDue: state.interestDue,
    penaltyDue: state.penaltyDue,
    credit: state.credit,
    totalOwed: owed,
    dues: state.interestDue + state.penaltyDue,
    overdue: state.interestDue + state.penaltyDue > 0,
    settled,
    lastPaymentDate: payments.length ? payments[payments.length - 1].date : null,
    nextDueDate: settled || loan.status === 'closed' ? null : nextDueDate(loan, today),
    rows,
  };
}

/** Register page for one loan and one month: opening, charges, receipts, closing. */
export function monthStatement(loan, entries, month) {
  const { first, last } = monthBounds(month);
  const before = replay(loan, entries.filter((e) => e.date < first));
  const upto = replay(loan, entries.filter((e) => e.date <= last));
  const inMonth = upto.rows.filter((r) => r.date >= first && r.date <= last);
  const sum = (kind) => inMonth.filter((r) => r.kind === kind).reduce((a, r) => a + r.amount, 0);
  return {
    opening: totalOwed(before.state),
    openingState: before.state,
    disbursed: sum('disbursement'),
    interest: sum('interest'),
    penalty: sum('penalty'),
    paid: sum('payment'),
    waived: sum('waiver'),
    closing: totalOwed(upto.state),
    closingState: upto.state,
    rows: inMonth,
  };
}
