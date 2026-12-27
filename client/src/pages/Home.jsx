import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { useMeta } from '../meta.js';
import { Page, Stat, Loading, ErrorBox, Empty, useLoad } from '../ui.jsx';
import { money, fmtDate, fmtDay, daysFromToday } from '../format.js';

const KIND_ICON = { payment: '⬇️', disbursement: '⬆️', interest: '➕', penalty: '⚠️', waiver: '✂️', expense: '🧾', income: '💰' };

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
  const dash = useLoad(() => api(`/dashboard?month=${month}`), [month]);
  const today = useLoad(() => api(`/entries?from=${meta.today}&to=${meta.today}`), [meta.today]);

  return (
    <Page title="Sule Khaata" action={<Link to="/settings" className="iconbtn" aria-label={t('nav_settings')}>⚙️</Link>}>
      {dash.loading && !dash.data ? <Loading /> : dash.error ? <ErrorBox error={dash.error} retry={dash.reload} /> : (
        <>
          <div className="grid2">
            <Stat hero label={t('to_collect')} value={money(dash.data.totals.lentTotal)}
              sub={t('people_count', { n: dash.data.totals.activeLentCount })} />
            <Stat label={t('interest_due')} tone={dash.data.totals.lentInterestDue + dash.data.totals.lentPenaltyDue > 0 ? 'warn' : ''}
              value={money(dash.data.totals.lentInterestDue + dash.data.totals.lentPenaltyDue)}
              sub={t('overdue_count', { n: dash.data.totals.overdueCount })} />
            <Stat label={t('we_owe')} value={money(dash.data.totals.borrowedTotal)} />
            <Stat label={t('spent_this_month')} tone="bad" value={money(dash.data.thisMonth.expenses)} />
          </div>

          <button className="btn" style={{ marginTop: 12 }} onClick={() => navigate('/quick')}>✍️ {t('q_title')}</button>
          <div className="grid2" style={{ marginTop: 12 }}>
            <button className="btn secondary" onClick={() => navigate('/add?type=receive')}>⬇️ {t('t_receive')}</button>
            <button className="btn secondary" onClick={() => navigate('/add?type=expense')}>🧾 {t('t_expense')}</button>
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
        {today.loading && !today.data ? <Loading /> : today.error ? <ErrorBox error={today.error} retry={today.reload} /> :
          today.data.length === 0 ? <Empty>{t('nothing_today')}</Empty> : (
            <div className="list">
              {today.data.map((e) => {
                const sign = entrySign(e);
                return (
                  <div key={e.id} className="item" onClick={() => e.loan_id && navigate(`/loans/${e.loan_id}`)}>
                    <span>{KIND_ICON[e.kind]}</span>
                    <div className="grow"><strong>{entryTitle(e, t)}</strong>{e.note && e.source !== 'system' && <div className="small muted">{e.note}</div>}</div>
                    <span className={`num ${sign > 0 ? 'good' : sign < 0 ? 'bad' : ''}`}>{money(e.amount)}</span>
                  </div>
                );
              })}
            </div>
          )}
      </section>
    </Page>
  );
}
