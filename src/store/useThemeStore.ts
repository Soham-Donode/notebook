import { create } from 'zustand';

export type Theme = 'light' | 'dark';
export type ThemePreference = Theme | 'system';

interface ThemeState {
  theme: Theme;
  preference: ThemePreference;
  setTheme: (preference: ThemePreference) => void;
  toggleTheme: () => void;
}

const STORAGE_KEY = 'notebook-theme';
const systemTheme = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-color-scheme: dark)')
  : undefined;

function readPreference(): ThemePreference {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // The OS preference is also available when local storage is disabled.
  }
  return 'system';
}

function applyTheme(preference: ThemePreference): Theme {
  const theme = preference === 'system' ? (systemTheme?.matches ? 'dark' : 'light') : preference;
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.documentElement.style.colorScheme = theme;
  }
  return theme;
}

const initialPreference = readPreference();
export const useThemeStore = create<ThemeState>((set, get) => ({
  preference: initialPreference,
  theme: applyTheme(initialPreference),
  setTheme: (preference) => {
    try {
      localStorage.setItem(STORAGE_KEY, preference);
    } catch {
      // Still apply the preference for this session.
    }
    set({ preference, theme: applyTheme(preference) });
  },
  toggleTheme: () => get().setTheme(get().theme === 'light' ? 'dark' : 'light'),
}));

const onSystemThemeChange = () => {
  if (useThemeStore.getState().preference === 'system') {
    useThemeStore.setState({ theme: applyTheme('system') });
  }
};
systemTheme?.addEventListener('change', onSystemThemeChange);
if (import.meta.hot) {
  import.meta.hot.dispose(() => systemTheme?.removeEventListener('change', onSystemThemeChange));
}
