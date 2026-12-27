import { Link, useNavigate } from 'react-router-dom';
import { ArrowDownLeft, ArrowUpRight, ChevronRight, PenLine, Percent, ReceiptIndianRupee, Scissors, Settings2, TriangleAlert, Wallet } from 'lucide-react';
import { useI18n } from '../i18n.jsx';
import { useMeta } from '../meta.js';
import { Page, Loading, ErrorBox, Empty, useLoad } from '../ui.jsx';
import { money, fmtDate, fmtDay, daysFromToday } from '../format.js';

const ICON = { payment: ArrowDownLeft, disbursement: ArrowUpRight, interest: Percent, penalty: TriangleAlert, waiver: Scissors, expense: ReceiptIndianRupee, income: Wallet };

export function entryTitle(e, t) {
  if (e.kind === 'expense') return e.category || t('k_expense');
  if (e.kind === 'income') return e.category || t('k_income');
  const who = e.person_name || '';
  if (e.kind === 'payment') return e.direction === 'borrowed' ? t('k_paid_to', { who }) : t('k_received_from', { who });
  if (e.kind === 'disbursement') return e.direction === 'borrowed' ? t('k_borrowed_from', { who }) : t('k_lent_to', { who });
  return `${t(`k_${e.kind}`)} · ${who}`;
}

// Money-in kinds are shown green, money-out red.
export function entrySign(e) {
  if (e.kind === 'expense') return -1;
  if (e.kind === 'income') return 1;
  if (e.kind === 'payment') return e.direction === 'borrowed' ? -1 : 1;
  if (e.kind === 'disbursement') return e.direction === 'borrowed' ? 1 : -1;
  return 0;
}

export default function Home() {
  const { t, lang } = useI18n();
  const { meta } = useMeta();
  const navigate = useNavigate();
  const month = meta.today.slice(0, 7);
  const dash = useLoad(`/dashboard?month=${month}`);
  const today = useLoad(`/entries?from=${meta.today}&to=${meta.today}`);

  const due = dash.data ? dash.data.totals.lentInterestDue + dash.data.totals.lentPenaltyDue : 0;

  return (
    <Page title="Sule Khaata" action={<Link to="/settings" className="iconbtn phoneonly" aria-label={t('nav_settings')}><Settings2 /></Link>}>
      {!dash.data && !dash.error ? <Loading /> : dash.error ? <ErrorBox error={dash.error} retry={dash.reload} /> : (
        <>
          <section className="hero">
            <div className="label">{t('to_collect')}</div>
            <div className="figure num">{money(dash.data.totals.lentTotal)}</div>
            <div className="label">
              {t('people_count', { n: dash.data.totals.activeLentCount })}
              {dash.data.totals.overdueCount > 0 && ` · ${t('overdue_count', { n: dash.data.totals.overdueCount })}`}
            </div>
          </section>

          <button type="button" className="ask" onClick={() => navigate('/add')}>
            <PenLine /><span>{t('ask')}</span>
          </button>

          <div className="card list figures">
            <Link to="/people"><span className="grow">{t('interest_due')}</span><strong className="num">{money(due)}</strong><ChevronRight className="more" /></Link>
            <Link to="/people"><span className="grow">{t('we_owe')}</span><strong className="num">{money(dash.data.totals.borrowedTotal)}</strong><ChevronRight className="more" /></Link>
            <Link to="/expenses"><span className="grow">{t('spent_this_month')}</span><strong className="num">{money(dash.data.thisMonth.expenses)}</strong><ChevronRight className="more" /></Link>
          </div>

          <div className="grid2">
            <button className="btn secondary" onClick={() => navigate('/add?type=receive')}><ArrowDownLeft /> {t('t_receive')}</button>
            <button className="btn secondary" onClick={() => navigate('/add?type=expense')}><ReceiptIndianRupee /> {t('t_expense')}</button>
          </div>

          {dash.data.overdue.length > 0 && (
            <section className="card">
              <h2>{t('overdue_title')}</h2>
              <div className="list">
                {dash.data.overdue.map((o) => (
                  <Link key={o.loan_id} to={`/loans/${o.loan_id}`}>
                    <div className="grow">
                      <strong>{o.person}</strong>
                      <div className="small muted">{o.lastPaymentDate ? t('last_paid', { d: fmtDate(o.lastPaymentDate, lang) }) : t('never_paid')}</div>
                    </div>
                    <span className="num bad">{money(o.dues)}</span>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {dash.data.upcoming.length > 0 && (
            <section className="card">
              <h2>{t('upcoming_title')}</h2>
              <div className="list">
                {dash.data.upcoming.map((u) => {
                  const days = daysFromToday(u.date, meta.today);
                  return (
                    <Link key={u.loan_id} to={`/loans/${u.loan_id}`}>
                      <div className="grow"><strong>{u.person}</strong><div className="small muted">{u.direction === 'lent' ? t('they_pay') : t('we_pay')}</div></div>
                      <span className="small">{fmtDay(u.date, lang)} <span className="muted">({days <= 0 ? t('today') : t('in_days', { n: days })})</span></span>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}

      <section className="card">
        <h2>{t('today_entries')}</h2>
        {!today.data && !today.error ? <Loading /> : today.error ? <ErrorBox error={today.error} retry={today.reload} /> :
          today.data.length === 0 ? <Empty>{t('nothing_today')}</Empty> : (
            <div className="list">
              {today.data.map((e) => {
                const sign = entrySign(e);
                const Icon = sign > 0 ? ArrowDownLeft : sign < 0 && e.loan_id ? ArrowUpRight : ICON[e.kind];
                const Row = e.loan_id ? 'button' : 'div';
                return (
                  <Row key={e.id} className="item" {...(e.loan_id ? { type: 'button', onClick: () => navigate(`/loans/${e.loan_id}`) } : {})}>
                    <span className={`chip ${sign > 0 ? 'in' : sign < 0 ? 'out' : ''}`}><Icon /></span>
                    <div className="grow"><strong>{entryTitle(e, t)}</strong>{e.note && e.source !== 'system' && <div className="small muted">{e.note}</div>}</div>
                    <strong className={`num ${sign > 0 ? 'good' : ''}`}>{sign > 0 ? '+' : sign < 0 ? '−' : ''}{money(e.amount)}</strong>
                  </Row>
                );
              })}
            </div>
          )}
      </section>
    </Page>
  );
}
