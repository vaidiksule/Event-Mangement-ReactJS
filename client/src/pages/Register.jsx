import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Printer } from 'lucide-react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { useMeta } from '../meta.js';
import { Page, MonthNav, Loading, ErrorBox, Empty, Stat, useLoad } from '../ui.jsx';
import { money, fmtShort } from '../format.js';

const dash = (v) => (v ? money(v) : '–');

function Section({ rows, title, t, lang }) {
  if (rows.length === 0) return null;
  const sum = (k) => rows.reduce((a, r) => a + r[k] + (k === 'opening' ? r.disbursed : 0), 0);
  return (
    <>
      <h2 style={{ margin: '18px 0 0' }}>{title}</h2>
      {rows.map((r) => (
        <section className="card regcard" key={r.loan_id}>
          <div className="row between">
            <div className="grow">
              <Link to={`/loans/${r.loan_id}`}><strong>{r.person}</strong></Link>
              <div className="small muted">
                {r.rate_percent}% {r.rate_period === 'month' ? t('per_month') : t('per_year')}
                {r.entries.filter((e) => e.kind === 'payment').map((e) => ` · ${fmtShort(e.date, lang)}: ${money(e.amount)}`).join('')}
              </div>
            </div>
            <div className="right"><div className="small muted">{t('closing')}</div><strong className="num">{money(r.closing)}</strong></div>
          </div>
          <div className="eq">
            <div><span className="l">{t('opening')}</span><span className="num">{money(r.opening + r.disbursed)}</span></div>
            <div><span className="l">+ {t('k_interest')}</span><span className="num">{dash(r.interest)}</span></div>
            <div><span className="l">+ {t('k_penalty')}</span><span className="num">{dash(r.penalty)}</span></div>
            <div><span className="l">− {t('register_paid')}</span><span className="num good">{dash(r.paid)}</span></div>
          </div>
        </section>
      ))}
      <div className="grid2">
        <Stat label={`${t('total')} · ${t('opening')}`} value={money(sum('opening'))} />
        <Stat label={`${t('total')} · ${t('closing')}`} value={money(sum('closing'))} />
        <Stat label={`${t('total')} · ${t('k_interest')} + ${t('k_penalty')}`} value={money(sum('interest') + sum('penalty'))} />
        <Stat label={`${t('total')} · ${t('register_paid')}`} tone="good" value={money(sum('paid'))} />
      </div>
    </>
  );
}

/** The paper register, month by month: opening + interest + penalty - paid = closing, per person. */
export default function Register() {
  const { t, lang } = useI18n();
  const { meta } = useMeta();
  const [month, setMonth] = useState(meta.today.slice(0, 7));
  const { data, error, loading, reload } = useLoad(`/register?month=${month}`);
  const rows = data?.rows || [];

  return (
    <Page title={t('register')} back="/reports" action={<button className="iconbtn noprint" aria-label={t('print')} onClick={() => window.print()}><Printer /></button>}>
      <MonthNav month={month} onChange={setMonth} />
      {loading && !data ? <Loading /> : error ? <ErrorBox error={error} retry={reload} /> : rows.length === 0 ? <Empty>{t('no_register')}</Empty> : (
        <>
          <Section rows={rows.filter((r) => r.direction === 'lent')} title={t('we_lent_section')} t={t} lang={lang} />
          <Section rows={rows.filter((r) => r.direction === 'borrowed')} title={t('we_borrowed_section')} t={t} lang={lang} />
        </>
      )}
    </Page>
  );
}
