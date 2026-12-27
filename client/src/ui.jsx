import { useEffect, useRef, useState, useCallback, createContext, useContext } from 'react';
import { ChevronLeft, ChevronRight, X, CloudOff } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { load, peek } from './api.js';
import { useI18n } from './i18n.jsx';
import { monthLabel, shiftMonth, parseRupees } from './format.js';

// ----- toast -----
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }) {
  const [toast, setToast] = useState(null);
  const show = useCallback((message, kind = 'ok') => setToast({ message, kind, id: Date.now() }), []);
  useEffect(() => {
    if (!toast) return undefined;
    const id = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(id);
  }, [toast]);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {toast && <div className={`toast ${toast.kind === 'err' ? 'err' : ''}`} role="status" onClick={() => setToast(null)}>{toast.message}</div>}
    </ToastCtx.Provider>
  );
}

// ----- layout -----
export function Page({ title, back, action, children }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  return (
    <>
      <header className="topbar">
        {back && <button className="iconbtn" aria-label={t('back')} onClick={() => (typeof back === 'string' ? navigate(back) : navigate(-1))}><ChevronLeft /></button>}
        <h1>{title}</h1>
        {action}
      </header>
      <main className="page">{children}</main>
    </>
  );
}

export function Stat({ label, value, tone, hero, sub }) {
  return (
    <div className={`stat ${hero ? 'hero' : ''}`}>
      <div className="label">{label}</div>
      <div className={`value num ${tone || ''}`}>{value}</div>
      {sub && <div className="small muted">{sub}</div>}
    </div>
  );
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>;
}

/** Grey shapes where the content will be, so the screen does not jump when it arrives. */
export function Loading({ rows = 3 }) {
  const { t } = useI18n();
  return (
    <div className="skeleton" role="status" aria-label={t('loading')}>
      {Array.from({ length: rows }, (_, i) => <div key={i} />)}
    </div>
  );
}

/** A button that says what it is doing while it works. */
export function Button({ busy, busyText, disabled, className = '', children, ...rest }) {
  const { t } = useI18n();
  return (
    <button className={`btn ${className}`} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy ? <><span className="spinner" aria-hidden="true" />{busyText || t('saving')}</> : children}
    </button>
  );
}

/** Thin moving line at the top while anything is being fetched or saved. */
export function TopProgress() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let timer;
    const h = (e) => { clearTimeout(timer); timer = setTimeout(() => setOn(e.detail), e.detail ? 200 : 80); };
    window.addEventListener('sk-busy', h);
    return () => { clearTimeout(timer); window.removeEventListener('sk-busy', h); };
  }, []);
  return on ? <div className="topprogress" aria-hidden="true" /> : null;
}

export function ErrorBox({ error, retry }) {
  const { t } = useI18n();
  return (
    <div className="card stack">
      <div className="row"><CloudOff className="bad" /><span>{error?.status === 0 ? t('err_offline') : t('err_generic')}</span></div>
      {retry && <button className="btn secondary" onClick={retry}>{t('retry')}</button>}
    </div>
  );
}

// ----- forms -----
export function Field({ label, hint, children }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <div className="hint">{hint}</div>}
    </label>
  );
}

export function AmountInput({ label, value, onChange, big, autoFocus, hint }) {
  const paise = parseRupees(value);
  const { t } = useI18n();
  return (
    <Field label={label} hint={hint ?? (paise ? t('amount_words', { v: (paise / 100).toLocaleString('en-IN') }) : undefined)}>
      <input
        className={`input ${big ? 'big' : ''}`}
        inputMode="decimal"
        autoFocus={autoFocus}
        placeholder="0"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^\d.,]/g, ''))}
      />
    </Field>
  );
}

export function Segmented({ options, value, onChange }) {
  return (
    <div className="seg" role="group">
      {options.map((o) => (
        <button key={o.value} type="button" className={value === o.value ? 'on' : ''} aria-pressed={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Modal({ title, onClose, children }) {
  const { t } = useI18n();
  const box = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement;
    if (!box.current?.contains(before)) box.current?.focus();
    const h = (e) => {
      if (e.key === 'Escape') return close.current();
      if (e.key !== 'Tab' || !box.current) return undefined;
      const all = [...box.current.querySelectorAll('button, input, select, textarea, a[href]')].filter((x) => !x.disabled);
      const [first, last] = [all[0], all.at(-1)];
      if (e.shiftKey ? [first, box.current].includes(document.activeElement) : document.activeElement === last) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
      return undefined;
    };
    window.addEventListener('keydown', h);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', h); document.body.style.overflow = ''; before?.focus?.(); };
  }, []);
  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet" ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="row between"><h2>{title}</h2><button className="iconbtn" aria-label={t('close')} onClick={onClose}><X /></button></div>
        {children}
      </div>
    </div>
  );
}

export function MonthNav({ month, onChange }) {
  const { t, lang } = useI18n();
  return (
    <div className="monthnav noprint">
      <button className="iconbtn" aria-label={t('prev_month')} onClick={() => onChange(shiftMonth(month, -1))}><ChevronLeft /></button>
      <strong>{monthLabel(month, lang)}</strong>
      <button className="iconbtn" aria-label={t('next_month')} onClick={() => onChange(shiftMonth(month, 1))}><ChevronRight /></button>
    </div>
  );
}

/** Data for a screen. What was seen before is shown at once while a fresh copy is fetched. */
export function useLoad(path) {
  const [state, setState] = useState({ path, data: peek(path) ?? null, error: null, loading: true });
  const latest = useRef(0);
  const run = useCallback(() => {
    const mine = ++latest.current;
    const current = () => mine === latest.current;
    setState((s) => ({ path, data: s.path === path ? s.data ?? peek(path) ?? null : peek(path) ?? null, error: null, loading: true }));
    load(path).then(
      (data) => current() && setState({ path, data, error: null, loading: false }),
      (error) => current() && setState({ path, data: null, error, loading: false }),
    );
  }, [path]);
  useEffect(() => { run(); return () => { latest.current++; }; }, [run]);
  // On the first render after the path changes, do not show the previous path's figures.
  const now = state.path === path ? state : { data: peek(path) ?? null, error: null, loading: true };
  return { ...now, reload: run };
}

export const initials = (name) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '?';
