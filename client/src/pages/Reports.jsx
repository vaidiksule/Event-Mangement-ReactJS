import { useState } from 'react';
import { Link } from 'react-router-dom';
import { BookText } from 'lucide-react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { useMeta } from '../meta.js';
import { Page, Stat, MonthNav, Loading, ErrorBox, Empty, useLoad } from '../ui.jsx';
import { money, monthLabel } from '../format.js';

export function monthBoundsOf(month) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return { first: `${month}-01`, last: `${month}-${String(last).padStart(2, '0')}` };
}

function Trend({ trend, lang, t }) {
  const max = Math.max(1, ...trend.flatMap((m) => [m.in, m.out]));
  return (
    <>
      <div className="bars" role="img" aria-label={t('trend_title')}>
        {trend.map((m) => (
          <div className="col" key={m.month}>
            <div className="pair">
              <div className="bar in" style={{ height: `${(m.in / max) * 100}%` }} title={money(m.in)} />
              <div className="bar out" style={{ height: `${(m.out / max) * 100}%` }} title={money(m.out)} />
            </div>
            <div className="lbl">{monthLabel(m.month, lang).split(' ')[0].slice(0, 3)}</div>
          </div>
        ))}
      </div>
      <div className="legend"><span><i style={{ background: 'var(--in)' }} />{t('money_in')}</span><span><i style={{ background: 'var(--spent)' }} />{t('money_out')}</span></div>
    </>
  );
}

export default function Reports() {
  const { t, lang } = useI18n();
  const { meta } = useMeta();
  const [month, setMonth] = useState(meta.today.slice(0, 7));
  const { data, error, loading, reload } = useLoad(`/dashboard?month=${month}`);

  return (
    <Page title={t('nav_reports')} action={<Link to="/register" className="iconbtn" aria-label={t('register')}><BookText /></Link>}>
      <MonthNav month={month} onChange={setMonth} />
      {loading && !data ? <Loading /> : error ? <ErrorBox error={error} retry={reload} /> : (() => {
        const m = data.thisMonth;
        const catMax = Math.max(1, ...data.byCategory.map((c) => c.amount));
        return (
          <>
            <div className="grid2">
              <Stat hero label={t('net')} value={money(m.in - m.out)} />
              <Stat label={t('money_in')} tone="good" value={money(m.in)} />
              <Stat label={t('money_out')} value={money(m.out)} />
              <Stat label={t('interest_received')} tone="good" value={money(m.interestReceived + m.penaltyReceived)} />
            </div>

            <section className="card">
              <h2>{t('where_money_went')}</h2>
              <div className="stack small">
                <Row label={t('lent_out_m')} v={m.lentOut} />
                <Row label={t('repaid_m')} v={m.repaid} />
                <Row label={t('expenses_m')} v={m.expenses} />
              </div>
              <h2 style={{ marginTop: 16 }}>{t('where_money_came')}</h2>
              <div className="stack small">
                <Row label={t('principal_back')} v={m.principalReturned} good />
                <Row label={t('interest_received')} v={m.interestReceived} good />
                <Row label={t('penalty_received')} v={m.penaltyReceived} good />
                <Row label={t('borrowed_m')} v={m.borrowedIn} good />
                <Row label={t('other_income')} v={m.income} good />
              </div>
            </section>

            <section className="card">
              <h2>{t('trend_title')}</h2>
              <Trend trend={data.trend} lang={lang} t={t} />
            </section>

            <section className="card">
              <h2>{t('expenses_by_category')}</h2>
              {data.byCategory.length === 0 ? <Empty>{t('no_expenses')}</Empty> : (
                <div className="stack">
                  {data.byCategory.map((c) => (
                    <div key={c.category}>
                      <div className="row between small"><span>{c.category}</span><span className="num">{money(c.amount)}</span></div>
                      <div className="hbar"><div style={{ width: `${(c.amount / catMax) * 100}%` }} /></div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="card">
              <h2>{t('position')}</h2>
              <div className="stack small">
                <Row label={t('lent_principal')} v={data.totals.lentPrincipal} />
                <Row label={t('interest_due')} v={data.totals.lentInterestDue + data.totals.lentPenaltyDue} />
                <Row label={t('we_owe')} v={data.totals.borrowedTotal} />
              </div>
            </section>
          </>
        );
      })()}
    </Page>
  );
}

function Row({ label, v, good }) {
  return <div className="row between"><span>{label}</span><span className={`num ${v ? (good ? 'good' : '') : 'muted'}`}>{money(v)}</span></div>;
}
