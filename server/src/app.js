import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { audit, getSetting, setSetting, tx, DATA_DIR } from './db.js';
import { pinIsSet, setPin, validPinFormat, login, logout, logoutAll, requireAuth } from './auth.js';
import {
  DEFAULT_CATEGORIES, todayStr, getLoan, loanEntries, insertEntry, syncLoan, syncAll,
  freezeHistory, loanWithSummary, loanDetail, getCategories, dashboard,
} from './ledger.js';
import { monthStatement, parseAllocation } from './engine.js';
import { snapshot } from './backup.js';
import { parseQuickEntry } from './parse.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIST = path.resolve(here, '../../client/dist');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (msg) => new HttpError(400, msg);

const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isMonth = (s) => typeof s === 'string' && /^\d{4}-\d{2}$/.test(s);
const posInt = (n) => Number.isInteger(n) && n > 0;
const str = (v, max = 500) => (v == null ? null : String(v).trim().slice(0, max) || null);

const LOAN_ENTRY_KINDS = ['disbursement', 'payment', 'waiver', 'penalty', 'interest'];

function parseTerms(body, existing = {}) {
  const t = { ...existing, ...body };
  const out = {};
  out.direction = t.direction;
  if (!['lent', 'borrowed'].includes(out.direction)) throw bad('direction must be lent or borrowed');
  out.rate_percent = Number(t.rate_percent);
  if (!(out.rate_percent >= 0 && out.rate_percent <= 100)) throw bad('rate_percent must be 0-100');
  out.rate_period = t.rate_period || 'month';
  if (!['month', 'year'].includes(out.rate_period)) throw bad('rate_period must be month or year');
  out.interest_type = t.interest_type || 'simple';
  if (!['simple', 'compound'].includes(out.interest_type)) throw bad('interest_type must be simple or compound');
  out.interest_basis = t.interest_basis || 'start';
  if (!['start', 'daily'].includes(out.interest_basis)) throw bad('interest_basis must be start or daily');
  out.expected_monthly = t.expected_monthly == null || t.expected_monthly === '' ? null : Number(t.expected_monthly);
  if (out.expected_monthly !== null && !posInt(out.expected_monthly)) throw bad('expected_monthly must be paise > 0 or empty');
  out.penalty_type = t.penalty_type || 'none';
  if (!['none', 'fixed', 'percent', 'manual'].includes(out.penalty_type)) throw bad('invalid penalty_type');
  out.penalty_value = Number(t.penalty_value) || 0;
  if (out.penalty_value < 0) throw bad('penalty_value cannot be negative');
  out.allocation = parseAllocation(t.allocation).join(',');
  out.grace_days = Number.isInteger(Number(t.grace_days)) ? Number(t.grace_days) : 0;
  if (out.grace_days < 0 || out.grace_days > 60) throw bad('grace_days must be 0-60');
  out.notes = str(t.notes, 1000);
  return out;
}

function createLoan(db, { personId, startDate, amount, terms: t, note, source }) {
  const loanId = db
    .prepare(
      `INSERT INTO loans(person_id, direction, start_date, rate_percent, rate_period, interest_type, interest_basis,
         expected_monthly, penalty_type, penalty_value, allocation, grace_days, notes)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(personId, t.direction, startDate, t.rate_percent, t.rate_period, t.interest_type, t.interest_basis,
      t.expected_monthly, t.penalty_type, t.penalty_value, t.allocation, t.grace_days, t.notes).lastInsertRowid;
  insertEntry(db, { loan_id: loanId, person_id: personId, date: startDate, kind: 'disbursement', amount, note, source });
  audit(db, 'create', 'loan', loanId, { ...t, amount, source });
  return loanId;
}

const TERM_COLUMNS = [
  'direction', 'rate_percent', 'rate_period', 'interest_type', 'interest_basis', 'expected_monthly',
  'penalty_type', 'penalty_value', 'allocation', 'grace_days', 'notes',
];

export function createApp(db, { today = todayStr, serveClient = true } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  const api = express.Router();

  // ----- auth (open) -----
  api.get('/auth/status', (req, res) => res.json({ pinSet: pinIsSet(db) }));
  api.post('/auth/setup', (req, res) => {
    if (pinIsSet(db)) throw new HttpError(403, 'PIN already set');
    if (!validPinFormat(req.body.pin)) throw bad('PIN must be 4 to 8 digits');
    setPin(db, req.body.pin);
    audit(db, 'setup', 'auth', null);
    const r = login(db, req.body.pin);
    res.json({ token: r.token });
  });
  api.post('/auth/login', (req, res) => {
    const r = login(db, req.body.pin);
    if (r.error === 'locked') return res.status(429).json(r);
    if (r.error) return res.status(401).json(r);
    res.json({ token: r.token });
  });

  // ----- everything below needs a session -----
  api.use(requireAuth(db));

  api.post('/auth/logout', (req, res) => {
    logout(db, req.token);
    res.json({ ok: true });
  });
  api.post('/auth/change-pin', (req, res) => {
    if (!validPinFormat(req.body.newPin)) throw bad('PIN must be 4 to 8 digits');
    const check = login(db, req.body.oldPin);
    if (check.error) throw new HttpError(401, 'Current PIN is wrong');
    setPin(db, req.body.newPin);
    logoutAll(db);
    audit(db, 'change_pin', 'auth', null);
    const r = login(db, req.body.newPin);
    res.json({ token: r.token });
  });

  api.get('/meta', (req, res) => {
    res.json({
      today: today(),
      categories: getCategories(db),
      settings: { language: getSetting(db, 'language', 'en'), defaults: getSetting(db, 'loan_defaults', {}) },
    });
  });

  api.put('/settings', (req, res) => {
    const { language, categories, defaults } = req.body;
    if (language !== undefined) {
      if (!['en', 'hi'].includes(language)) throw bad('language must be en or hi');
      setSetting(db, 'language', language);
    }
    if (categories !== undefined) {
      if (!Array.isArray(categories) || categories.some((c) => typeof c !== 'string' || !c.trim())) throw bad('categories must be a list of names');
      setSetting(db, 'categories', [...new Set(categories.map((c) => c.trim()))]);
    }
    if (defaults !== undefined) setSetting(db, 'loan_defaults', defaults);
    res.json({ ok: true });
  });

  // ----- people -----
  api.get('/people', (req, res) => {
    const people = db.prepare('SELECT * FROM people WHERE archived = 0 ORDER BY name COLLATE NOCASE').all();
    const loans = db.prepare('SELECT * FROM loans').all().map((l) => loanWithSummary(db, l, today()));
    res.json(
      people.map((p) => {
        const mine = loans.filter((l) => l.person_id === p.id);
        const sum = (dir, f) => mine.filter((l) => l.direction === dir && l.status === 'active').reduce((a, l) => a + l.summary[f], 0);
        return {
          ...p,
          lent: sum('lent', 'totalOwed'),
          borrowed: sum('borrowed', 'totalOwed'),
          dues: sum('lent', 'dues'),
          overdue: mine.some((l) => l.direction === 'lent' && l.status === 'active' && l.summary.overdue),
          loanCount: mine.length,
        };
      }),
    );
  });

  api.post('/people', (req, res) => {
    const name = str(req.body.name, 120);
    if (!name) throw bad('name is required');
    const exists = db.prepare('SELECT id FROM people WHERE lower(name) = lower(?) AND archived = 0').get(name);
    if (exists && !req.body.allowDuplicate) throw new HttpError(409, 'A person with this name already exists');
    const id = db.prepare('INSERT INTO people(name, phone, notes) VALUES(?,?,?)').run(name, str(req.body.phone, 40), str(req.body.notes, 1000)).lastInsertRowid;
    audit(db, 'create', 'person', id, { name });
    res.status(201).json(db.prepare('SELECT * FROM people WHERE id = ?').get(id));
  });

  api.get('/people/:id', (req, res) => {
    const person = db.prepare('SELECT * FROM people WHERE id = ?').get(req.params.id);
    if (!person) throw new HttpError(404, 'Person not found');
    const loans = db.prepare('SELECT * FROM loans WHERE person_id = ? ORDER BY status, start_date DESC').all(person.id).map((l) => loanWithSummary(db, l, today()));
    res.json({ ...person, loans });
  });

  api.patch('/people/:id', (req, res) => {
    const person = db.prepare('SELECT * FROM people WHERE id = ?').get(req.params.id);
    if (!person) throw new HttpError(404, 'Person not found');
    const name = req.body.name !== undefined ? str(req.body.name, 120) : person.name;
    if (!name) throw bad('name is required');
    db.prepare('UPDATE people SET name = ?, phone = ?, notes = ?, archived = ? WHERE id = ?').run(
      name,
      req.body.phone !== undefined ? str(req.body.phone, 40) : person.phone,
      req.body.notes !== undefined ? str(req.body.notes, 1000) : person.notes,
      req.body.archived !== undefined ? (req.body.archived ? 1 : 0) : person.archived,
      person.id,
    );
    audit(db, 'update', 'person', person.id, req.body);
    res.json(db.prepare('SELECT * FROM people WHERE id = ?').get(person.id));
  });

  // ----- loans -----
  api.get('/loans', (req, res) => {
    const rows = req.query.person_id
      ? db.prepare('SELECT * FROM loans WHERE person_id = ?').all(req.query.person_id)
      : db.prepare('SELECT * FROM loans').all();
    res.json(rows.map((l) => loanWithSummary(db, l, today())));
  });

  api.post('/loans', (req, res) => {
    const person = db.prepare('SELECT id FROM people WHERE id = ?').get(req.body.person_id ?? null);
    if (!person) throw bad('person_id is invalid');
    if (!isDate(req.body.start_date)) throw bad('start_date must be YYYY-MM-DD');
    if (!posInt(req.body.amount)) throw bad('amount must be paise > 0');
    const t = parseTerms(req.body);
    const id = tx(db, () => createLoan(db, { personId: person.id, startDate: req.body.start_date, amount: req.body.amount, terms: t, note: str(req.body.note), source: str(req.body.source, 20) ?? 'manual' }));
    syncLoan(db, id, today());
    res.status(201).json(loanDetail(db, getLoan(db, id), today()));
  });

  api.get('/loans/:id', (req, res) => {
    const loan = getLoan(db, req.params.id);
    if (!loan) throw new HttpError(404, 'Loan not found');
    syncLoan(db, loan.id, today());
    res.json(loanDetail(db, loan, today()));
  });

  api.patch('/loans/:id', (req, res) => {
    const loan = getLoan(db, req.params.id);
    if (!loan) throw new HttpError(404, 'Loan not found');
    if (req.body.status !== undefined && !['active', 'closed'].includes(req.body.status)) throw bad('status must be active or closed');
    const t = parseTerms(req.body, loan);
    tx(db, () => {
      freezeHistory(db, loan.id); // changing terms never rewrites charges that were already made
      db.prepare(`UPDATE loans SET ${TERM_COLUMNS.map((c) => `${c} = ?`).join(', ')}, status = ? WHERE id = ?`).run(
        ...TERM_COLUMNS.map((c) => t[c]),
        req.body.status ?? loan.status,
        loan.id,
      );
      audit(db, 'update', 'loan', loan.id, { before: loan, changes: req.body });
    });
    syncLoan(db, loan.id, today());
    res.json(loanDetail(db, getLoan(db, loan.id), today()));
  });

  api.post('/loans/:id/recalculate', (req, res) => {
    const loan = getLoan(db, req.params.id);
    if (!loan) throw new HttpError(404, 'Loan not found');
    // Unlock edited charges so they are recomputed from the loan's current terms.
    db.prepare("UPDATE entries SET locked = 0 WHERE loan_id = ? AND system = 1 AND voided = 0").run(loan.id);
    db.prepare("UPDATE entries SET locked = 0, voided = 1 WHERE loan_id = ? AND system = 1 AND voided = 1").run(loan.id);
    syncLoan(db, loan.id, today());
    audit(db, 'recalculate', 'loan', loan.id);
    res.json(loanDetail(db, getLoan(db, loan.id), today()));
  });

  // ----- entries -----
  api.get('/entries', (req, res) => {
    const { from, to, kind, category, person_id, loan_id, q } = req.query;
    const where = ['e.voided = 0'];
    const args = [];
    if (from) { where.push('e.date >= ?'); args.push(from); }
    if (to) { where.push('e.date <= ?'); args.push(to); }
    if (kind) { where.push(`e.kind IN (${String(kind).split(',').map(() => '?').join(',')})`); args.push(...String(kind).split(',')); }
    if (category) { where.push('e.category = ?'); args.push(category); }
    if (person_id) { where.push('e.person_id = ?'); args.push(person_id); }
    if (loan_id) { where.push('e.loan_id = ?'); args.push(loan_id); }
    if (q) { where.push('(e.note LIKE ? OR p.name LIKE ? OR e.category LIKE ?)'); args.push(`%${q}%`, `%${q}%`, `%${q}%`); }
    const rows = db
      .prepare(
        `SELECT e.*, p.name AS person_name, l.direction AS direction FROM entries e
         LEFT JOIN people p ON p.id = e.person_id LEFT JOIN loans l ON l.id = e.loan_id
         WHERE ${where.join(' AND ')} ORDER BY e.date DESC, e.id DESC LIMIT 1000`,
      )
      .all(...args);
    res.json(rows);
  });

  api.post('/entries', (req, res) => {
    const b = req.body;
    if (!isDate(b.date)) throw bad('date must be YYYY-MM-DD');
    if (!posInt(b.amount)) throw bad('amount must be paise > 0');
    const kind = b.kind;
    let id;
    let loanId = null;
    if (LOAN_ENTRY_KINDS.includes(kind)) {
      const loan = getLoan(db, b.loan_id);
      if (!loan) throw bad('loan_id is required for this kind of entry');
      if (kind === 'disbursement' && b.date < loan.start_date) throw bad('A top-up cannot be before the loan start date');
      id = insertEntry(db, { loan_id: loan.id, person_id: loan.person_id, date: b.date, kind, amount: b.amount, note: str(b.note), source: str(b.source, 20) ?? 'manual' });
      loanId = loan.id;
    } else if (kind === 'expense' || kind === 'income') {
      const category = str(b.category, 80) ?? (kind === 'expense' ? 'Other' : 'Income');
      id = insertEntry(db, { date: b.date, kind, amount: b.amount, category, note: str(b.note), source: str(b.source, 20) ?? 'manual' });
    } else {
      throw bad('unknown kind');
    }
    audit(db, 'create', 'entry', id, b);
    if (loanId) syncLoan(db, loanId, today());
    res.status(201).json(db.prepare('SELECT * FROM entries WHERE id = ?').get(id));
  });

  api.patch('/entries/:id', (req, res) => {
    const e = db.prepare('SELECT * FROM entries WHERE id = ? AND voided = 0').get(req.params.id);
    if (!e) throw new HttpError(404, 'Entry not found');
    const b = req.body;
    if (b.date !== undefined && !isDate(b.date)) throw bad('date must be YYYY-MM-DD');
    if (b.amount !== undefined && !posInt(b.amount)) throw bad('amount must be paise > 0');
    db.prepare("UPDATE entries SET date = ?, amount = ?, note = ?, category = ?, locked = CASE WHEN system = 1 THEN 1 ELSE locked END, updated_at = datetime('now') WHERE id = ?").run(
      b.date ?? e.date,
      b.amount ?? e.amount,
      b.note !== undefined ? str(b.note) : e.note,
      b.category !== undefined ? str(b.category, 80) : e.category,
      e.id,
    );
    audit(db, 'update', 'entry', e.id, { before: e, changes: b });
    if (e.loan_id) syncLoan(db, e.loan_id, today());
    res.json(db.prepare('SELECT * FROM entries WHERE id = ?').get(e.id));
  });

  api.delete('/entries/:id', (req, res) => {
    const e = db.prepare('SELECT * FROM entries WHERE id = ? AND voided = 0').get(req.params.id);
    if (!e) throw new HttpError(404, 'Entry not found');
    // Entries are never destroyed. Automatic charges stay voided + locked so they are not recreated.
    db.prepare("UPDATE entries SET voided = 1, locked = CASE WHEN system = 1 THEN 1 ELSE locked END, updated_at = datetime('now') WHERE id = ?").run(e.id);
    audit(db, 'void', 'entry', e.id, e);
    if (e.loan_id) syncLoan(db, e.loan_id, today());
    res.json({ ok: true });
  });


  // ----- quick entry: free text -> drafts -> confirmed entries -----
  api.post('/parse', (req, res) => {
    const text = typeof req.body.text === 'string' ? req.body.text.slice(0, 2000) : '';
    if (!text.trim()) throw bad('text is required');
    const people = db.prepare('SELECT id, name FROM people WHERE archived = 0').all();
    const loans = db.prepare("SELECT * FROM loans WHERE status = 'active'").all().map((l) => {
      const w = loanWithSummary(db, l, today());
      return { id: l.id, person_id: l.person_id, direction: l.direction, status: l.status, start_date: l.start_date, totalOwed: w.summary.totalOwed };
    });
    res.json(parseQuickEntry(text, { people, loans, categories: getCategories(db), today: today() }));
  });

  api.post('/quick/commit', (req, res) => {
    const list = req.body.items;
    if (!Array.isArray(list) || list.length === 0 || list.length > 50) throw bad('items must be a list of 1-50 entries');
    const categories = getCategories(db);
    const touched = new Set();
    const results = tx(db, () =>
      list.map((it) => {
        if (!isDate(it.date)) throw bad('date must be YYYY-MM-DD');
        if (!posInt(it.amount)) throw bad('amount must be paise > 0');
        const source = 'quick';
        if (it.kind === 'expense' || it.kind === 'income') {
          const category = str(it.category, 80) ?? (it.kind === 'expense' ? 'Other' : 'Income');
          if (it.kind === 'expense' && !categories.includes(category)) throw bad('unknown category');
          return { kind: it.kind, id: insertEntry(db, { date: it.date, kind: it.kind, amount: it.amount, category, note: str(it.note), source }) };
        }
        if (it.kind === 'receive' || it.kind === 'repay') {
          const loan = getLoan(db, it.loan_id);
          if (!loan || loan.status !== 'active') throw bad('loan_id is required for a payment');
          if (loan.direction !== (it.kind === 'receive' ? 'lent' : 'borrowed')) throw bad('that loan is the other way round');
          touched.add(loan.id);
          return { kind: it.kind, loan_id: loan.id, id: insertEntry(db, { loan_id: loan.id, person_id: loan.person_id, date: it.date, kind: 'payment', amount: it.amount, note: str(it.note), source }) };
        }
        if (it.kind === 'lend' || it.kind === 'borrow') {
          const direction = it.kind === 'lend' ? 'lent' : 'borrowed';
          if (it.topup_loan_id) {
            const loan = getLoan(db, it.topup_loan_id);
            if (!loan || loan.status !== 'active' || loan.direction !== direction) throw bad('cannot add to that loan');
            if (it.date < loan.start_date) throw bad('A top-up cannot be before the loan start date');
            touched.add(loan.id);
            return { kind: it.kind, loan_id: loan.id, id: insertEntry(db, { loan_id: loan.id, person_id: loan.person_id, date: it.date, kind: 'disbursement', amount: it.amount, note: str(it.note), source }) };
          }
          let personId = it.person_id;
          if (!personId && str(it.new_person_name, 120)) {
            const name = str(it.new_person_name, 120);
            personId = db.prepare('SELECT id FROM people WHERE lower(name) = lower(?) AND archived = 0').get(name)?.id
              ?? db.prepare('INSERT INTO people(name) VALUES(?)').run(name).lastInsertRowid;
          }
          if (!db.prepare('SELECT 1 FROM people WHERE id = ?').get(personId ?? null)) throw bad('person is required');
          const terms = parseTerms({ rate_percent: 3, ...(it.terms || {}), direction });
          const loanId = createLoan(db, { personId, startDate: it.date, amount: it.amount, terms, note: str(it.note), source });
          touched.add(loanId);
          return { kind: it.kind, loan_id: loanId };
        }
        throw bad('unknown kind');
      }),
    );
    audit(db, 'quick_commit', 'entry', null, { text: str(req.body.text, 2000), count: results.length });
    for (const id of touched) syncLoan(db, id, today());
    res.status(201).json({ results });
  });

  // ----- reports -----
  api.get('/dashboard', (req, res) => {
    const month = isMonth(req.query.month) ? req.query.month : today().slice(0, 7);
    syncAll(db, today());
    res.json(dashboard(db, month, today()));
  });

  api.get('/register', (req, res) => {
    const month = isMonth(req.query.month) ? req.query.month : today().slice(0, 7);
    syncAll(db, today());
    const loans = db.prepare('SELECT * FROM loans').all();
    const people = new Map(db.prepare('SELECT id, name FROM people').all().map((p) => [p.id, p.name]));
    const rows = loans
      .map((loan) => ({ loan, st: monthStatement(loan, loanEntries(db, loan.id), month) }))
      .filter(({ st }) => st.opening !== 0 || st.rows.length > 0 || st.closing !== 0)
      .map(({ loan, st }) => ({
        loan_id: loan.id,
        person_id: loan.person_id,
        person: people.get(loan.person_id),
        direction: loan.direction,
        rate_percent: loan.rate_percent,
        rate_period: loan.rate_period,
        opening: st.opening,
        disbursed: st.disbursed,
        interest: st.interest,
        penalty: st.penalty,
        paid: st.paid,
        waived: st.waived,
        closing: st.closing,
        entries: st.rows.map((r) => ({ id: r.id, date: r.date, kind: r.kind, amount: r.amount, note: r.note, alloc: r.alloc })),
      }))
      .sort((a, b) => a.person.localeCompare(b.person));
    res.json({ month, rows });
  });

  api.post('/close', (req, res) => {
    const n = syncAll(db, today());
    res.json({ loansChecked: n });
  });

  api.get('/backup', (req, res) => {
    const file = snapshot(db, path.join(DATA_DIR, 'tmp'), `download-${Date.now()}.db`);
    res.download(file, `sule-khaata-${today()}.db`, () => fs.rm(file, () => {}));
  });

  api.use((req, res) => res.status(404).json({ error: 'not found' }));
  app.use('/api', api);

  if (serveClient && fs.existsSync(CLIENT_DIST)) {
    app.use(express.static(CLIENT_DIST, { index: false, maxAge: '1h' }));
    app.get('*', (req, res) => res.sendFile(path.join(CLIENT_DIST, 'index.html')));
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid JSON' });
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });

  return app;
}
