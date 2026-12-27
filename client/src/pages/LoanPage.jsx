import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { ArrowDownLeft, ArrowUpRight, Plus, RefreshCw, Scissors, Settings2, TriangleAlert } from 'lucide-react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { useMeta } from '../meta.js';
import { Button, Page, Stat, Loading, ErrorBox, Modal, Field, AmountInput, useLoad, useToast } from '../ui.jsx';
import TermsForm, { termsFromLoan, termsToPayload } from '../TermsForm.jsx';
import { money, fmtDate, fmtShort, parseRupees, toRupeeText } from '../format.js';

const KIND_LABEL = { disbursement: 'k_disbursement', interest: 'k_interest', penalty: 'k_penalty', payment: 'k_payment', waiver: 'k_waiver' };

export default function LoanPage() {
  const { id } = useParams();
  const { t, lang } = useI18n();
  const { meta } = useMeta();
  const toast = useToast();
  const { data, error, loading, reload } = useLoad(`/loans/${id}`);
  const [modal, setModal] = useState(null); // 'terms' | {entry} | 'topup' | 'penalty' | 'waiver'

  const done = (msg) => { setModal(null); reload(); if (msg) toast(msg); };

  if (loading && !data) return <Page title="…" back><Loading /></Page>;
  if (error) return <Page title="" back><ErrorBox error={error} retry={reload} /></Page>;
  const loan = data;
  const s = loan.summary;
  const lent = loan.direction === 'lent';

  return (
    <Page title={loan.person.name} back={`/people/${loan.person_id}`}
      action={<button className="iconbtn" aria-label={t('terms')} onClick={() => setModal('terms')}><Settings2 /></button>}>
      <div className="small muted" style={{ margin: '-4px 0 8px' }}>
        {lent ? t('we_lent') : t('we_borrowed')} · {t('since', { d: fmtDate(loan.start_date, lang) })} · {loan.rate_percent}% {loan.rate_period === 'month' ? t('per_month') : t('per_year')}
        {loan.interest_type === 'compound' ? ` · ${t('compound')}` : ''} {loan.status === 'closed' && <span className="badge">{t('closed')}</span>}
      </div>

      <div className="grid2">
        <Stat hero label={lent ? t('to_collect') : t('we_owe')} value={money(s.totalOwed)} sub={s.settled ? t('settled') : s.nextDueDate ? t('next_due', { d: fmtDate(s.nextDueDate, lang) }) : ''} />
        <Stat label={t('principal')} value={money(s.principal)} />
        <Stat label={t('interest_only')} tone={s.interestDue > 0 ? 'warn' : ''} value={money(s.interestDue)} />
        <Stat label={t('penalty_due')} tone={s.penaltyDue > 0 ? 'bad' : ''} value={money(s.penaltyDue)} />
      </div>
      {s.credit > 0 && <div className="card good">{t('advance', { v: money(s.credit) })}</div>}

      {loan.status === 'active' && (
        <div className="grid2" style={{ marginTop: 12 }}>
          <button className="btn" onClick={() => setModal('payment')}>{lent ? <><ArrowDownLeft /> {t('t_receive')}</> : <><ArrowUpRight /> {t('t_repay')}</>}</button>
          <button className="btn secondary" onClick={() => setModal('topup')}><Plus /> {lent ? t('add_more_lent') : t('add_more_borrowed')}</button>
          <button className="btn secondary small" onClick={() => setModal('penalty')}><TriangleAlert /> {t('add_penalty')}</button>
          <button className="btn secondary small" onClick={() => setModal('waiver')}><Scissors /> {t('add_waiver')}</button>
        </div>
      )}

      <section className="card">
        <h2>{t('ledger')}</h2>
        <table className="ledger">
          <thead>
            <tr><th>{t('date')}</th><th>{t('details')}</th><th className="r">{t('charged')}</th><th className="r">{t('paid')}</th><th className="r">{t('balance')}</th></tr>
          </thead>
          <tbody>
            {loan.rows.map((r) => {
              const charge = r.kind === 'disbursement' || r.kind === 'interest' || r.kind === 'penalty';
              return (
                <tr key={r.id} className="tap" onClick={() => setModal({ entry: r })}>
                  <td className="num">{fmtShort(r.date, lang)}</td>
                  <td>
                    {t(KIND_LABEL[r.kind])}{r.system ? <RefreshCw className="auto" aria-hidden="true" /> : ''}
                    {r.alloc && <div className="small muted">{allocText(r.alloc, t)}</div>}
                    {r.note && !r.system && <div className="small muted">{r.note}</div>}
                  </td>
                  <td className="r num">{charge ? money(r.amount) : ''}</td>
                  <td className="r num good">{!charge ? money(r.amount) : ''}</td>
                  <td className="r num">{money(r.balance)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="small muted" style={{ marginTop: 8 }}><RefreshCw className="auto" aria-hidden="true" /> {t('auto_hint')}</div>
      </section>

      {modal === 'terms' && <TermsModal loan={loan} onClose={() => setModal(null)} onSaved={(m) => done(m || t('saved'))} />}
      {modal && modal.entry && <EntryModal entry={modal.entry} onClose={() => setModal(null)} onSaved={() => done(t('saved'))} />}
      {['payment', 'topup', 'penalty', 'waiver'].includes(modal) && (
        <QuickEntry loan={loan} kind={modal} today={meta.today} onClose={() => setModal(null)}
          onSaved={(m) => done(m)} />
      )}
    </Page>
  );
}

function allocText(a, t) {
  const parts = [];
  if (a.penalty) parts.push(`${t('k_penalty')} ${money(a.penalty)}`);
  if (a.interest) parts.push(`${t('k_interest')} ${money(a.interest)}`);
  if (a.principal) parts.push(`${t('principal')} ${money(a.principal)}`);
  if (a.credit) parts.push(`${t('advance_short')} ${money(a.credit)}`);
  return parts.join(' · ');
}

function QuickEntry({ loan, kind, today, onClose, onSaved }) {
  const { t } = useI18n();
  const toast = useToast();
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const apiKind = kind === 'topup' ? 'disbursement' : kind;
  const titles = { payment: loan.direction === 'lent' ? t('t_receive') : t('t_repay'), topup: t('add_more'), penalty: t('add_penalty'), waiver: t('add_waiver') };
  const save = async (e) => {
    e.preventDefault();
    const paise = parseRupees(amount);
    if (!paise) return toast(t('enter_amount'), 'err');
    setBusy(true);
    try {
      await api('/entries', { method: 'POST', body: { kind: apiKind, loan_id: loan.id, date, amount: paise, note } });
      onSaved(t('saved'));
    } catch { setBusy(false); toast(t('err_generic'), 'err'); }
  };
  return (
    <Modal title={titles[kind]} onClose={onClose}>
      <form onSubmit={save}>
        <AmountInput big autoFocus label={t('amount')} value={amount} onChange={setAmount} />
        <Field label={t('date')}><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label={t('note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <Button busy={busy}>{t('save')}</Button>
      </form>
    </Modal>
  );
}

function EntryModal({ entry, onClose, onSaved }) {
  const { t } = useI18n();
  const toast = useToast();
  const [amount, setAmount] = useState(toRupeeText(entry.amount));
  const [date, setDate] = useState(entry.date);
  const [note, setNote] = useState(entry.note || '');
  const save = async (e) => {
    e.preventDefault();
    const paise = parseRupees(amount);
    if (!paise) return toast(t('enter_amount'), 'err');
    try { await api(`/entries/${entry.id}`, { method: 'PATCH', body: { amount: paise, date, note } }); onSaved(); } catch { toast(t('err_generic'), 'err'); }
  };
  const remove = async () => {
    if (!window.confirm(t('confirm_delete'))) return;
    try { await api(`/entries/${entry.id}`, { method: 'DELETE' }); onSaved(); } catch { toast(t('err_generic'), 'err'); }
  };
  return (
    <Modal title={t(KIND_LABEL[entry.kind])} onClose={onClose}>
      {entry.system ? <div className="hint">{t('system_edit_hint')}</div> : null}
      <form onSubmit={save}>
        <AmountInput label={t('amount')} value={amount} onChange={setAmount} />
        <Field label={t('date')}><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label={t('note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <div className="stack">
          <button className="btn">{t('save')}</button>
          <button type="button" className="btn secondary" onClick={remove}>{t('delete')}</button>
        </div>
      </form>
    </Modal>
  );
}

function TermsModal({ loan, onClose, onSaved }) {
  const { t } = useI18n();
  const toast = useToast();
  const [terms, setTerms] = useState(termsFromLoan(loan));
  const [busy, setBusy] = useState(false);
  const patch = async (body, msg) => {
    setBusy(true);
    try { await api(`/loans/${loan.id}`, { method: 'PATCH', body }); onSaved(msg); } catch { setBusy(false); toast(t('err_generic'), 'err'); }
  };
  const recalc = async () => {
    if (!window.confirm(t('confirm_recalc'))) return;
    setBusy(true);
    try { await api(`/loans/${loan.id}/recalculate`, { method: 'POST' }); onSaved(); } catch { setBusy(false); toast(t('err_generic'), 'err'); }
  };
  return (
    <Modal title={t('terms')} onClose={onClose}>
      <div className="hint">{t('terms_note')}</div>
      <TermsForm value={terms} onChange={setTerms} />
      <div className="stack">
        <Button busy={busy} onClick={() => patch(termsToPayload(terms))}>{t('save')}</Button>
        <button className="btn secondary" disabled={busy} onClick={recalc}>{t('recalculate')}</button>
        {loan.status === 'active'
          ? <button className="btn secondary" disabled={busy} onClick={() => patch({ status: 'closed' })}>{t('close_loan')}</button>
          : <button className="btn secondary" disabled={busy} onClick={() => patch({ status: 'active' })}>{t('reopen_loan')}</button>}
      </div>
    </Modal>
  );
}
