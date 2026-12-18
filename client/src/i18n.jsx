import { createContext, useContext, useMemo, useState, useCallback } from 'react';
import { STRINGS } from './strings.js';

const Ctx = createContext({ lang: 'en', setLang: () => {}, t: (k) => k });
export const useI18n = () => useContext(Ctx);

const LANG_KEY = 'sk_lang';
const readLang = () => {
  try { return localStorage.getItem(LANG_KEY) || 'en'; } catch { return 'en'; }
};

export function I18nProvider({ children }) {
  const [lang, setLangState] = useState(readLang);
  const setLang = useCallback((l) => {
    setLangState(l);
    try { localStorage.setItem(LANG_KEY, l); } catch { /* storage blocked */ }
    document.documentElement.lang = l;
  }, []);
  const value = useMemo(
    () => ({
      lang,
      setLang,
      t: (key, vars) => {
        let s = STRINGS[lang]?.[key] ?? STRINGS.en[key] ?? key;
        if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, v);
        return s;
      },
    }),
    [lang, setLang],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
