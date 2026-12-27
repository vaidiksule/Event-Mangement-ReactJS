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
import { parseStatement, ImportError } from './statements/index.js';
import { review, remember } from './importer.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIST = path.resolve(here, '../../client/dist');

import { HttpError, bad, isDate, isMonth, posInt, str, parseTerms, createLoan, commitDraft } from './drafts.js';

const LOAN_ENTRY_KINDS = ['disbursement', 'payment', 'waiver', 'penalty', 'interest'];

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
    const results = tx(db, () => list.map((it) => commitDraft(db, it, { categories, touched, source: 'quick' })));
    audit(db, 'quick_commit', 'entry', null, { text: str(req.body.text, 2000), count: results.length });
    for (const id of touched) syncLoan(db, id, today());
    res.status(201).json({ results });
  });

  // ----- statement import (bank / PhonePe / Paytm files) -----
  const activeLoansBrief = () =>
    db.prepare("SELECT * FROM loans WHERE status = 'active'").all().map((l) => ({
      id: l.id, person_id: l.person_id, direction: l.direction, status: l.status, start_date: l.start_date,
      totalOwed: loanWithSummary(db, l, today()).summary.totalOwed,
    }));

  api.post('/import/parse', express.raw({ type: () => true, limit: '15mb' }), async (req, res) => {
    const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    let mapping;
    try { mapping = req.query.mapping ? JSON.parse(String(req.query.mapping)) : undefined; } catch { throw bad('mapping must be JSON'); }
    try {
      const parsed = await parseStatement({ buffer, filename: String(req.query.filename || ''), password: req.get('x-statement-password') || undefined, mapping });
      const people = db.prepare('SELECT id, name FROM people WHERE archived = 0').all();
      const r = review(db, parsed.txns, { people, loans: activeLoansBrief(), categories: getCategories(db) });
      res.json({ format: parsed.format, warnings: parsed.warnings, skippedLines: parsed.skipped ?? 0, total: parsed.txns.length, alreadyImported: r.alreadyImported, rows: r.rows });
    } catch (err) {
      if (err instanceof ImportError) return res.status(422).json({ error: err.code, headers: err.headers, sample: err.sample });
      throw err;
    }
  });

  const DIRECTION_KINDS = { in: ['receive', 'borrow', 'income', 'ignore'], out: ['repay', 'lend', 'expense', 'ignore'] };

  api.post('/import/commit', (req, res) => {
    const { items } = req.body;
    if (!Array.isArray(items) || items.length === 0 || items.length > 3000) throw bad('items must be a list of 1-3000 lines');
    const categories = getCategories(db);
    const account = str(req.body.account, 60);
    const touched = new Set();
    const summary = tx(db, () => {
      const importId = db.prepare('INSERT INTO imports(filename, account, format, row_count) VALUES(?,?,?,?)').run(str(req.body.filename, 200), account, str(req.body.format, 30), items.length).lastInsertRowid;
      const out = { saved: 0, ignored: 0, skipped: 0 };
      for (const it of items) {
        if (typeof it.fingerprint !== 'string' || !/^[0-9a-f]{24}(\.\d+)?$/.test(it.fingerprint)) throw bad('bad fingerprint');
        if (!['in', 'out'].includes(it.direction)) throw bad('direction must be in or out');
        if (!DIRECTION_KINDS[it.direction].includes(it.kind)) throw bad(`a payment ${it.direction === 'in' ? 'received' : 'made'} cannot be saved as ${it.kind}`);
        if (db.prepare('SELECT 1 FROM imported_txns WHERE fingerprint = ?').get(it.fingerprint)) { out.skipped++; continue; }
        if (!isDate(it.date) || !posInt(it.amount)) throw bad('bad date or amount');
        const description = str(it.description, 200) ?? '';
        let result = null;
        if (it.kind === 'ignore') out.ignored++;
        else {
          const note = str(it.note) ?? str(`${account ? `${account}: ` : ''}${description}`, 200);
          result = commitDraft(db, { ...it, note }, { categories, touched, source: 'import' });
          out.saved++;
        }
        db.prepare('INSERT INTO imported_txns(fingerprint, import_id, entry_id, loan_id, txn_date, amount, direction, description, action) VALUES(?,?,?,?,?,?,?,?,?)').run(
          it.fingerprint, importId, result?.id ?? null, result?.loan_id ?? null, it.date, it.amount, it.direction, description, it.kind,
        );
        if (it.remember && it.key) {
          const personId = it.person_id || (result?.loan_id ? getLoan(db, result.loan_id)?.person_id : null);
          remember(db, str(it.key, 80), it.kind, { person_id: personId, category: str(it.category, 80) });
        }
      }
      db.prepare('UPDATE imports SET saved_count = ? WHERE id = ?').run(out.saved, importId);
      audit(db, 'import', 'import', importId, { ...out, account, filename: str(req.body.filename, 200) });
      return out;
    });
    for (const id of touched) syncLoan(db, id, today());
    res.status(201).json(summary);
  });

  api.get('/imports', (req, res) => {
    res.json(db.prepare('SELECT * FROM imports ORDER BY id DESC LIMIT 20').all());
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
