import { useEffect, useState, useCallback } from 'react';
import { Routes, Route, Navigate, NavLink, useLocation } from 'react-router-dom';
import { api, getToken, setToken } from './api.js';
import { I18nProvider, useI18n } from './i18n.jsx';
import { ToastProvider, Loading } from './ui.jsx';
import Login from './pages/Login.jsx';
import Home from './pages/Home.jsx';
import People from './pages/People.jsx';
import PersonPage from './pages/PersonPage.jsx';
import LoanPage from './pages/LoanPage.jsx';
import AddEntry from './pages/AddEntry.jsx';
import Import from './pages/Import.jsx';
import Expenses from './pages/Expenses.jsx';
import Reports from './pages/Reports.jsx';
import Register from './pages/Register.jsx';
import Settings from './pages/Settings.jsx';
import QuickEntry from './pages/QuickEntry.jsx';
import { MetaContext } from './meta.js';

function Tabs() {
  const { t } = useI18n();
  const items = [
    ['/', '🏠', t('nav_home'), true],
    ['/people', '👥', t('nav_people')],
    ['/add', '＋', t('nav_add'), false, 'plus'],
    ['/expenses', '🧾', t('nav_expenses')],
    ['/reports', '📊', t('nav_reports')],
  ];
  return (
    <div className="tabs">
      <nav>
        {items.map(([to, ico, label, end, cls]) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => `${cls || ''} ${isActive ? 'on' : ''}`}>
            <span className="ico">{ico}</span>
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

function Shell() {
  const [phase, setPhase] = useState('loading'); // loading | setup | login | ready
  const [meta, setMeta] = useState(null);
  const { setLang } = useI18n();
  const location = useLocation();

  const loadMeta = useCallback(async () => {
    const m = await api('/meta');
    setMeta(m);
    try {
      if (!localStorage.getItem('sk_lang')) setLang(m.settings.language);
    } catch { /* storage blocked */ }
    setPhase('ready');
  }, [setLang]);

  const boot = useCallback(async () => {
    try {
      const status = await api('/auth/status');
      if (!status.pinSet) return setPhase('setup');
      if (!getToken()) return setPhase('login');
      await loadMeta();
    } catch (err) {
      setPhase(err.status === 401 ? 'login' : 'offline');
    }
  }, [loadMeta]);

  useEffect(() => {
    boot();
    const h = () => setPhase('login');
    window.addEventListener('sk-unauth', h);
    return () => window.removeEventListener('sk-unauth', h);
  }, [boot]);

  if (phase === 'loading') return <Loading />;
  if (phase === 'offline') return <OfflineScreen retry={boot} />;
  if (phase === 'setup' || phase === 'login') {
    return <Login mode={phase} onDone={async (token) => { setToken(token); await loadMeta(); }} />;
  }

  const logout = async () => {
    try { await api('/auth/logout', { method: 'POST' }); } catch { /* already gone */ }
    setToken(null);
    setPhase('login');
  };

  return (
    <MetaContext.Provider value={{ meta, refreshMeta: loadMeta, logout }}>
      <div className="app">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/people" element={<People />} />
          <Route path="/people/:id" element={<PersonPage />} />
          <Route path="/loans/:id" element={<LoanPage />} />
          <Route path="/add" element={<AddEntry />} />
          <Route path="/quick" element={<QuickEntry />} />
          <Route path="/import" element={<Import />} />
          <Route path="/expenses" element={<Expenses />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/register" element={<Register />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        {location.pathname !== '/register' && <Tabs />}
      </div>
    </MetaContext.Provider>
  );
}

function OfflineScreen({ retry }) {
  const { t } = useI18n();
  return (
    <div className="login">
      <h1>Sule Khaata</h1>
      <p className="muted">{t('err_offline')}</p>
      <button className="btn" onClick={retry}>{t('retry')}</button>
    </div>
  );
}

export default function App() {
  return (
    <I18nProvider>
      <ToastProvider>
        <Shell />
      </ToastProvider>
    </I18nProvider>
  );
}
