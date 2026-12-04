import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Theme = 'day' | 'night';

const STORAGE_KEY = 'bts-tool-theme';

export function systemTheme(prefersDark: boolean): Theme {
  return prefersDark ? 'night' : 'day';
}

export function resolveTheme(manual: Theme | null, prefersDark: boolean): Theme {
  return manual ?? systemTheme(prefersDark);
}

function readManual(): Theme | null {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'day' || saved === 'night') return saved;
  } catch {
    /* private mode */
  }
  return null;
}

type ThemeValue = {
  theme: Theme;
  setTheme: (theme: Theme) => void;
};

const ThemeContext = createContext<ThemeValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [manual, setManual] = useState<Theme | null>(readManual);
  const [prefersDark, setPrefersDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  const theme = resolveTheme(manual, prefersDark);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setPrefersDark(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'night');
    document.documentElement.style.colorScheme = theme === 'night' ? 'dark' : 'light';
  }, [theme]);

  const value = useMemo<ThemeValue>(() => ({
    theme,
    setTheme: (next) => {
      setManual(next);
      try { localStorage.setItem(STORAGE_KEY, next); } catch { /* ignore */ }
    },
  }), [theme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('useTheme');
  return value;
}
