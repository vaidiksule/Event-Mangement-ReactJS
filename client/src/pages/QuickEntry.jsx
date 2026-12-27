import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowDownLeft, ArrowUpRight, Check, CircleHelp, FileUp, ReceiptIndianRupee, UserPlus, Wallet, X } from 'lucide-react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { useMeta } from '../meta.js';
import { Button, ErrorBox, Page, useLoad, useToast } from '../ui.jsx';
import { DEFAULT_TERMS, termsToPayload } from '../TermsForm.jsx';
import { money, parseRupees, toRupeeText, fmtShort, fmtDay } from '../format.js';
// The same reader the server uses. Running it here means no waiting and no internet for this step.
import { parseQuickEntry } from '../../../server/src/parse.js';

const KINDS = ['receive', 'lend', 'expense', 'repay', 'borrow', 'income'];
const LOAN_KINDS = ['receive', 'repay', 'lend', 'borrow'];
const DIRECTION = { receive: 'lent', repay: 'borrowed', lend: 'lent', borrow: 'borrowed' };
export const KIND_ICON = { receive: ArrowDownLeft, borrow: ArrowDownLeft, income: Wallet, lend: ArrowUpRight, repay: ArrowUpRight, expense: ReceiptIndianRupee };
export const MONEY_IN = ['receive', 'borrow', 'income'];
const TITLE = { receive: 'k_received_from', repay: 'k_paid_to', lend: 'k_lent_to', borrow: 'k_borrowed_from' };

const toDraft = (it, key) => ({
  key,
  kind: it.kind,
  amount: toRupeeText(it.amount),
  date: it.date,
  person_id: it.person_id ? String(it.person_id) : '',
  new_person_name: it.new_person_name || '',
  candidates: it.candidates || [],
  loan_id: it.loan_id ? String(it.loan_id) : '',
  topup_loan_id: '',
  category: it.category || '',
  issues: it.issues || [],
  clause: it.clause,
});

function problem(d) {
  if (!parseRupees(d.amount)) return 'amount';
  if (!d.date) return 'date';
  if (LOAN_KINDS.includes(d.kind) && !d.person_id && !d.new_person_name.trim()) return 'person';
  if (['receive', 'repay'].includes(d.kind) && !d.loan_id) return 'loan';
  if (d.kind === 'expense' && !d.category) return 'category';
  return null;
}

export default function QuickEntry() {
  const { t, lang } = useI18n();
  const { meta } = useMeta();
  const toast = useToast();
  const navigate = useNavigate();
  const people = useLoad('/people');
  const loans = useLoad('/loans');
  const [text, setText] = useState('');
  const [settled, setSettled] = useState(''); // the text as of the last pause
  const [edits, setEdits] = useState({}); // changes made on a card, kept while the rest of the text changes
  const [removed, setRemoved] = useState([]);
  const [saving, setSaving] = useState(false);
  const known = !!(people.data && loans.data);

  // Read again shortly after each pause in typing or speaking.
  useEffect(() => {
    const id = setTimeout(() => setSettled(text), 300);
    return () => clearTimeout(id);
  }, [text]);
  const read = useMemo(() => (settled.trim() && known ? parseQuickEntry(settled, {
    people: people.data,
    loans: loans.data.map((l) => ({ ...l, totalOwed: l.summary.totalOwed })),
    categories: meta.categories,
    today: meta.today,
  }) : { items: [], ignored: [] }), [settled, known, people.data, loans.data, meta.categories, meta.today]);

  const drafts = useMemo(() => {
    const count = {};
    return read.items
      .map((it) => { const n = (count[it.clause] = (count[it.clause] || 0) + 1); return toDraft(it, `${it.clause}#${n}`); })
      .filter((d) => !removed.includes(d.key))
      .map((d) => ({ ...d, ...edits[d.key] }));
  }, [read.items, edits, removed]);

  const patch = (key, p) => setEdits((e) => ({ ...e, [key]: { ...e[key], ...p } }));
  const reading = text !== settled;
  const waiting = drafts.filter(problem).length;

  const save = async () => {
    setSaving(true);
    const terms = termsToPayload({ ...DEFAULT_TERMS, ...(meta.settings.defaults || {}) });
    try {
      await api('/quick/commit', {
        method: 'POST',
        body: {
          text,
          items: drafts.map((d) => ({
            kind: d.kind,
            amount: parseRupees(d.amount),
            date: d.date,
            person_id: d.person_id ? Number(d.person_id) : undefined,
            new_person_name: !d.person_id && d.new_person_name.trim() ? d.new_person_name.trim() : undefined,
            loan_id: d.loan_id ? Number(d.loan_id) : undefined,
            topup_loan_id: d.topup_loan_id ? Number(d.topup_loan_id) : undefined,
            category: d.category || undefined,
            terms,
          })),
        },
      });
      toast(t('q_saved', { n: drafts.length }));
      navigate('/');
    } catch {
      setSaving(false);
      toast(t('err_generic'), 'err');
    }
  };

  const loadError = (!people.data && people.error) || (!loans.data && loans.error);
  return (
    <Page title={t('nav_add')}>
      <div className="writer">
        <textarea rows={3} autoFocus disabled={saving} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('q_example')} aria-label={t('q_what')} />
        <div className="writer-status" role="status">
          {!text.trim() ? <span>{t('q_hint')}</span>
            : loadError ? <span className="bad">{t('q_no_names')}</span>
              : reading || !known ? <><span className="reading" aria-hidden="true"><i /><i /><i /></span>{known ? t('q_reading') : t('q_names')}</>
                : drafts.length ? <><Check className="good" />{t('q_understood', { n: drafts.length })}</>
                  : <><CircleHelp className="warn" />{t('q_nothing')}</>}
        </div>
      </div>
      {loadError && <ErrorBox error={loadError} retry={() => { people.reload(); loans.reload(); }} />}

      {text.trim() && known ? (
        <>
          <div className={reading ? 'drafts is-reading' : 'drafts'}>
            {drafts.map((d) => (
              <DraftCard key={d.key} d={d} people={people.data} loans={loans.data} meta={meta}
                onChange={(p) => patch(d.key, p)} onRemove={() => setRemoved((r) => [...r, d.key])} t={t} lang={lang} />
            ))}
          </div>
          {read.ignored.length > 0 && !reading && (
            <p className="small muted">{t('q_ignored')} {read.ignored.map((c) => `“${c}”`).join(', ')}</p>
          )}
          {drafts.length > 0 && (
            <>
              <Button busy={saving} disabled={reading || waiting > 0} onClick={save}>{t('q_save_all', { n: drafts.length })}</Button>
              {waiting > 0 && !reading && <p className="small warn center"><CircleHelp /> {t('q_waiting', { n: waiting })}</p>}
            </>
          )}
        </>
      ) : (
        <section>
          <h2 className="sectiontitle">{t('q_or')}</h2>
          <div className="card list">
            {KINDS.map((k) => {
              const Icon = KIND_ICON[k];
              return (
                <button key={k} type="button" className="item" onClick={() => navigate(`/add?type=${k}`)}>
                  <span className={`chip ${MONEY_IN.includes(k) ? 'in' : 'out'}`}><Icon /></span><span className="grow">{t(`t_${k}`)}</span>
                </button>
              );
            })}
          </div>
          <div className="card list">
            <button type="button" className="item" onClick={() => navigate('/import')}><span className="chip"><FileUp /></span><span className="grow">{t('imp_title')}</span></button>
          </div>
        </section>
      )}
    </Page>
  );
}

function DraftCard({ d, people, loans, meta, onChange, onRemove, t, lang }) {
  const direction = DIRECTION[d.kind];
  const openLoans = (kind, personId) => loans.filter((l) => l.status === 'active' && l.direction === DIRECTION[kind] && String(l.person_id) === personId);
  const personLoans = direction && d.person_id ? openLoans(d.kind, d.person_id) : [];
  const options = useMemo(() => {
    const ids = new Set(d.candidates.map((c) => c.id));
    const list = people.filter((p) => ids.has(p.id));
    return list.length ? list : people;
  }, [people, d.candidates]);
  const prob = problem(d);
  const [open, setOpen] = useState(false);
  const wasProblem = useRef(false);
  if (prob) wasProblem.current = true; // keep the choices in view after answering, so nothing jumps
  const editing = open || wasProblem.current;

  const oneLoan = (kind, personId) => {
    const ls = ['receive', 'repay'].includes(kind) && personId ? openLoans(kind, personId) : [];
    return ls.length === 1 ? String(ls[0].id) : '';
  };
  const setPerson = (person_id) => onChange({ person_id, loan_id: oneLoan(d.kind, person_id), topup_loan_id: '', issues: [] });
  const setKind = (kind) => onChange({
    kind, loan_id: oneLoan(kind, d.person_id), topup_loan_id: '', category: kind === 'expense' ? d.category || meta.categories[0] : d.category,
    issues: d.issues.filter((i) => i.startsWith('person')),
  });
  const loanLabel = (l) => `${fmtShort(l.start_date, lang)} · ${money(l.summary.totalOwed)}`;

  const who = people.find((p) => String(p.id) === d.person_id)?.name || d.new_person_name;
  const title = direction ? (who ? t(TITLE[d.kind], { who }) : t(`t_${d.kind}`)) : d.category || t(`t_${d.kind}`);
  const terms = { ...DEFAULT_TERMS, ...(meta.settings.defaults || {}) };
  const isNewLoan = ['lend', 'borrow'].includes(d.kind) && !d.topup_loan_id;
  const loan = loans.find((l) => String(l.id) === (d.loan_id || d.topup_loan_id));
  const Icon = KIND_ICON[d.kind];
  const inbound = MONEY_IN.includes(d.kind);
  // A question disappears once its answer is on the card.
  const questions = d.issues.filter((i) => ({
    person_unknown: false, // shown as a note, not a question
    no_open_loan: false, // see the "loan" problem below
    person_ambiguous: !d.person_id,
    loan_ambiguous: !d.loan_id,
    lend_new_or_topup: !d.topup_loan_id,
  }[i] ?? true));

  return (
    <section className={`card draft ${prob ? 'asks' : ''}`}>
      <div className="row">
        <span className={`chip ${inbound ? 'in' : 'out'}`}><Icon /></span>
        <div className="grow">
          <strong className="wrap">{title}</strong>
          <div className="small muted">
            {d.date === meta.today ? t('today_label') : d.date && fmtDay(d.date, lang)}
            {isNewLoan && ` · ${t('q_new_loan')}, ${terms.rate}% ${terms.period === 'month' ? t('per_month') : t('per_year')}`}
            {loan && ` · ${t('currently', { v: money(loan.summary.totalOwed) })}`}
          </div>
        </div>
        <strong className="num amount">{inbound ? '+' : '−'}{money(parseRupees(d.amount) || 0)}</strong>
      </div>

      {direction && prob !== 'loan' && !d.person_id && d.new_person_name && <div className="note"><UserPlus /> {t('i_person_unknown', { name: d.new_person_name })}</div>}
      {questions.map((i) => <div key={i} className="note warn"><CircleHelp /> {t(`i_${i}`, { name: d.new_person_name })}</div>)}
      {prob === 'loan' && personLoans.length === 0 && (
        <div className="note warn"><CircleHelp />
          <span>{t(d.kind === 'receive' ? 'q_need_lent' : 'q_need_borrowed', { who: who || '' })}{' '}
            <button type="button" className="linkbtn" onClick={() => setKind(d.kind === 'receive' ? 'borrow' : 'lend')}>{t(d.kind === 'receive' ? 'q_is_borrow' : 'q_is_lend')}</button>
          </span>
        </div>
      )}

      {editing && (
        <div className="draftform">
          <select className="input" value={d.kind} onChange={(e) => setKind(e.target.value)} aria-label={t('q_type')}>
            {KINDS.map((k) => <option key={k} value={k}>{t(`t_${k}`)}</option>)}
          </select>
          {direction && (
            <select className="input" value={d.person_id} onChange={(e) => setPerson(e.target.value)} aria-label={t('person')}>
              <option value="">{d.new_person_name ? `${t('new_person')}: ${d.new_person_name}` : t('choose')}</option>
              {options.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          {direction && !d.person_id && d.new_person_name && (
            <input className="input" aria-label={t('name')} defaultValue={d.new_person_name} onChange={(e) => e.target.value.trim() && onChange({ new_person_name: e.target.value })} />
          )}
          {['receive', 'repay'].includes(d.kind) && personLoans.length > 0 && (
            <select className="input" value={d.loan_id} onChange={(e) => onChange({ loan_id: e.target.value })} aria-label={t('loan')}>
              <option value="">{t('choose')}</option>
              {personLoans.map((l) => <option key={l.id} value={l.id}>{loanLabel(l)}</option>)}
            </select>
          )}
          {['lend', 'borrow'].includes(d.kind) && personLoans.length > 0 && (
            <select className="input" value={d.topup_loan_id} onChange={(e) => onChange({ topup_loan_id: e.target.value })} aria-label={t('loan')}>
              <option value="">{t('q_new_loan')}</option>
              {personLoans.map((l) => <option key={l.id} value={l.id}>{t('q_add_to_loan', { l: loanLabel(l) })}</option>)}
            </select>
          )}
          {d.kind === 'expense' && (
            <select className="input" value={d.category} onChange={(e) => onChange({ category: e.target.value, issues: [] })} aria-label={t('category')}>
              <option value="">{t('choose')}</option>
              {meta.categories.map((c) => <option key={c}>{c}</option>)}
            </select>
          )}
          {d.kind === 'income' && <input className="input" placeholder={t('category')} aria-label={t('category')} value={d.category} onChange={(e) => onChange({ category: e.target.value })} />}
          <div className="grid2">
            <input className="input" inputMode="decimal" aria-label={t('amount')} value={d.amount} onChange={(e) => onChange({ amount: e.target.value.replace(/[^\d.,]/g, '') })} />
            <input className="input" type="date" aria-label={t('date')} value={d.date} onChange={(e) => onChange({ date: e.target.value })} />
          </div>
        </div>
      )}

      <div className="row between draftfoot">
        {editing ? <span /> : <button type="button" className="linkbtn" onClick={() => setOpen(true)}>{t('q_change')}</button>}
        <button type="button" className="linkbtn quiet" onClick={onRemove}><X /> {t('q_remove')}</button>
      </div>
    </section>
  );
}
