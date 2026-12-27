import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { useMeta } from '../meta.js';
import { Button, ErrorBox, Page, Field, AmountInput, Loading, useLoad, useToast } from '../ui.jsx';
import TermsForm, { DEFAULT_TERMS, termsToPayload } from '../TermsForm.jsx';
import QuickEntry from './QuickEntry.jsx';
import { money, parseRupees } from '../format.js';

const TYPES = ['receive', 'lend', 'expense', 'repay', 'borrow', 'income'];

/** /add: write it in words. /add?type=...: fill in a form instead. */
export default function AddEntry() {
  const { t } = useI18n();
  const { meta } = useMeta();
  const [params] = useSearchParams();
  const type = params.get('type');
  if (!TYPES.includes(type)) return <QuickEntry />;
  return (
    <Page title={t(`t_${type}`)} back>
      {type === 'expense' || type === 'income'
        ? <SimpleEntry key={type} kind={type} today={meta.today} categories={meta.categories} />
        : <LoanEntry key={type} type={type} today={meta.today} preferredPerson={params.get('person')} />}
    </Page>
  );
}

function SimpleEntry({ kind, today, categories }) {
  const { t } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [category, setCategory] = useState(kind === 'expense' ? categories[0] : '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    const paise = parseRupees(amount);
    if (!paise) return toast(t('enter_amount'), 'err');
    setBusy(true);
    try {
      await api('/entries', { method: 'POST', body: { kind, date, amount: paise, category: category || undefined, note } });
      toast(t('saved_expense', { v: money(paise) }));
      navigate(kind === 'expense' ? '/expenses' : '/');
    } catch { setBusy(false); toast(t('err_generic'), 'err'); }
  };

  return (
    <form onSubmit={save}>
      <AmountInput big autoFocus label={t('amount')} value={amount} onChange={setAmount} />
      {kind === 'expense' ? (
        <Field label={t('category')}>
          <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
            {categories.map((c) => <option key={c}>{c}</option>)}
          </select>
        </Field>
      ) : (
        <Field label={t('category')}><input className="input" value={category} placeholder={t('optional')} onChange={(e) => setCategory(e.target.value)} /></Field>
      )}
      <Field label={t('date')}><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <Field label={t('note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <Button busy={busy}>{t('save')}</Button>
    </form>
  );
}

// receive / repay: a payment against an existing loan.  lend / borrow: a brand-new loan.
function LoanEntry({ type, today, preferredPerson }) {
  const { t } = useI18n();
  const { meta } = useMeta();
  const toast = useToast();
  const navigate = useNavigate();
  const isPayment = type === 'receive' || type === 'repay';
  const direction = type === 'receive' || type === 'lend' ? 'lent' : 'borrowed';
  const people = useLoad('/people');
  const loans = useLoad('/loans');

  const [personId, setPersonId] = useState(preferredPerson || '');
  const [newName, setNewName] = useState('');
  const [loanId, setLoanId] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [terms, setTerms] = useState({ ...DEFAULT_TERMS, ...(meta.settings.defaults || {}) });
  const [showTerms, setShowTerms] = useState(false);
  const [busy, setBusy] = useState(false);

  const personLoans = useMemo(
    () => (loans.data || []).filter((l) => String(l.person_id) === String(personId) && l.direction === direction && l.status === 'active'),
    [loans.data, personId, direction],
  );
  useEffect(() => { if (isPayment) setLoanId(personLoans.length === 1 ? String(personLoans[0].id) : ''); }, [personLoans, isPayment]);

  // For payments only list people who actually have an open loan in this direction.
  const candidates = useMemo(() => {
    if (!people.data || !loans.data) return [];
    if (!isPayment) return people.data;
    const ids = new Set(loans.data.filter((l) => l.direction === direction && l.status === 'active').map((l) => l.person_id));
    return people.data.filter((p) => ids.has(p.id));
  }, [people.data, loans.data, isPayment, direction]);

  const failed = (!people.data && people.error) || (!loans.data && loans.error);
  if (failed) return <ErrorBox error={failed} retry={() => { people.reload(); loans.reload(); }} />;
  if (!people.data || !loans.data) return <Loading />;

  const save = async (e) => {
    e.preventDefault();
    const paise = parseRupees(amount);
    if (!paise) return toast(t('enter_amount'), 'err');
    setBusy(true);
    try {
      if (isPayment) {
        if (!loanId) { setBusy(false); return toast(t('pick_loan'), 'err'); }
        await api('/entries', { method: 'POST', body: { kind: 'payment', loan_id: Number(loanId), date, amount: paise, note } });
        const after = await api(`/loans/${loanId}`);
        navigate(`/loans/${loanId}`, { replace: true });
        toast(t('saved_payment', { who: after.person.name, v: money(paise), left: money(after.summary.totalOwed) }));
      } else {
        let pid = personId;
        if (personId === 'new') {
          const p = await api('/people', { method: 'POST', body: { name: newName } });
          pid = p.id;
        }
        if (!pid) { setBusy(false); return toast(t('pick_person'), 'err'); }
        const loan = await api('/loans', { method: 'POST', body: { person_id: Number(pid), direction, start_date: date, amount: paise, note, ...termsToPayload(terms) } });
        navigate(`/loans/${loan.id}`, { replace: true });
        toast(t('saved_loan', { v: money(paise) }));
      }
    } catch (err) {
      setBusy(false);
      toast(err.status === 409 ? t('person_exists') : t('err_generic'), 'err');
    }
  };

  return (
    <form onSubmit={save}>
      <Field label={t('person')}>
        <select className="input" value={personId} onChange={(e) => setPersonId(e.target.value)}>
          <option value="">{t('choose')}</option>
          {candidates.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          {!isPayment && <option value="new">+ {t('new_person')}</option>}
        </select>
      </Field>
      {personId === 'new' && <Field label={t('name')}><input className="input" autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} /></Field>}
      {isPayment && personId && personLoans.length > 1 && (
        <Field label={t('loan')}>
          <select className="input" value={loanId} onChange={(e) => setLoanId(e.target.value)}>
            <option value="">{t('choose')}</option>
            {personLoans.map((l) => <option key={l.id} value={l.id}>{l.start_date} · {money(l.summary.totalOwed)}</option>)}
          </select>
        </Field>
      )}
      {isPayment && loanId && (() => {
        const l = personLoans.find((x) => String(x.id) === loanId);
        return l ? <div className="card small">{t('currently', { v: money(l.summary.totalOwed) })} · {t('dues', { v: money(l.summary.dues) })}</div> : null;
      })()}

      <AmountInput big label={t('amount')} value={amount} onChange={setAmount} />
      <Field label={t('date')}><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <Field label={t('note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>

      {!isPayment && (
        <>
          <button type="button" className="btn secondary" onClick={() => setShowTerms(!showTerms)} style={{ marginBottom: 12 }}>
            {showTerms ? <ChevronDown /> : <ChevronRight />} {t('terms')}: {terms.rate}% {terms.period === 'month' ? t('per_month') : t('per_year')}
          </button>
          {showTerms && <div className="card"><TermsForm value={terms} onChange={setTerms} /></div>}
        </>
      )}
      <Button busy={busy} disabled={!personId || (personId === 'new' && !newName.trim())}>{t('save')}</Button>
    </form>
  );
}
