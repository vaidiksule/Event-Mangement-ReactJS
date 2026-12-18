import { useI18n } from './i18n.jsx';
import { Field, Segmented } from './ui.jsx';
import { parseRupees, toRupeeText } from './format.js';

export const DEFAULT_TERMS = {
  rate: '3', period: 'month', interest_type: 'simple', basis: 'start', expected: '',
  penalty_type: 'none', penalty_value: '', grace: '0', allocation: 'penalty,interest,principal',
};

export function termsFromLoan(loan) {
  return {
    rate: String(loan.rate_percent),
    period: loan.rate_period,
    interest_type: loan.interest_type,
    basis: loan.interest_basis,
    expected: toRupeeText(loan.expected_monthly),
    penalty_type: loan.penalty_type,
    penalty_value: loan.penalty_type === 'fixed' ? toRupeeText(loan.penalty_value) : loan.penalty_value ? String(loan.penalty_value) : '',
    grace: String(loan.grace_days),
    allocation: loan.allocation,
  };
}

export function termsToPayload(f) {
  const fixed = f.penalty_type === 'fixed';
  return {
    rate_percent: Number(f.rate) || 0,
    rate_period: f.period,
    interest_type: f.interest_type,
    interest_basis: f.basis,
    expected_monthly: parseRupees(f.expected),
    penalty_type: f.penalty_type,
    penalty_value: f.penalty_type === 'none' || f.penalty_type === 'manual' ? 0 : fixed ? parseRupees(f.penalty_value) ?? 0 : Number(f.penalty_value) || 0,
    grace_days: Math.max(0, parseInt(f.grace, 10) || 0),
    allocation: f.allocation,
  };
}

export default function TermsForm({ value, onChange }) {
  const { t } = useI18n();
  const set = (patch) => onChange({ ...value, ...patch });
  return (
    <div>
      <Field label={t('rate')}>
        <div className="stack">
          <div className="row">
            <input className="input" inputMode="decimal" value={value.rate} onChange={(e) => set({ rate: e.target.value.replace(/[^\d.]/g, '') })} style={{ maxWidth: 130 }} />
            <span>%</span>
          </div>
          <Segmented value={value.period} onChange={(period) => set({ period })} options={[{ value: 'month', label: t('per_month') }, { value: 'year', label: t('per_year') }]} />
        </div>
      </Field>

      <Field label={t('interest_kind')} hint={value.interest_type === 'compound' ? t('compound_hint') : t('simple_hint')}>
        <Segmented value={value.interest_type} onChange={(interest_type) => set({ interest_type })}
          options={[{ value: 'simple', label: t('simple') }, { value: 'compound', label: t('compound') }]} />
      </Field>

      <Field label={t('basis')} hint={value.basis === 'daily' ? t('basis_daily_hint') : t('basis_start_hint')}>
        <Segmented value={value.basis} onChange={(basis) => set({ basis })}
          options={[{ value: 'start', label: t('basis_start') }, { value: 'daily', label: t('basis_daily') }]} />
      </Field>

      <Field label={t('expected_monthly')} hint={t('expected_hint')}>
        <input className="input" inputMode="decimal" placeholder={t('optional')} value={value.expected}
          onChange={(e) => set({ expected: e.target.value.replace(/[^\d.,]/g, '') })} />
      </Field>

      <Field label={t('penalty')} hint={t(`penalty_hint_${value.penalty_type}`)}>
        <select className="input" value={value.penalty_type} onChange={(e) => set({ penalty_type: e.target.value })}>
          <option value="none">{t('penalty_none')}</option>
          <option value="manual">{t('penalty_manual')}</option>
          <option value="fixed">{t('penalty_fixed')}</option>
          <option value="percent">{t('penalty_percent')}</option>
        </select>
      </Field>
      {(value.penalty_type === 'fixed' || value.penalty_type === 'percent') && (
        <>
          <Field label={value.penalty_type === 'fixed' ? t('penalty_amount') : t('penalty_pct')}>
            <input className="input" inputMode="decimal" value={value.penalty_value} onChange={(e) => set({ penalty_value: e.target.value.replace(/[^\d.,]/g, '') })} />
          </Field>
          <Field label={t('grace_days')} hint={t('grace_hint')}>
            <input className="input" inputMode="numeric" value={value.grace} onChange={(e) => set({ grace: e.target.value.replace(/\D/g, '') })} />
          </Field>
        </>
      )}

      <Field label={t('allocation')} hint={t('allocation_hint')}>
        <select className="input" value={value.allocation} onChange={(e) => set({ allocation: e.target.value })}>
          <option value="penalty,interest,principal">{t('alloc_pip')}</option>
          <option value="interest,penalty,principal">{t('alloc_ipp')}</option>
          <option value="interest,principal,penalty">{t('alloc_ip')}</option>
          <option value="principal,interest,penalty">{t('alloc_principal_first')}</option>
        </select>
      </Field>
    </div>
  );
}
