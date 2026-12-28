import { useCallback, useEffect, useState } from 'react';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

const STORAGE_KEY = 'color-scheme';

function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined') return 'dark';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function readStoredPreference(): ThemePreference {
  try {
    const val = window.localStorage.getItem(STORAGE_KEY);
    if (val === 'light' || val === 'dark') return val;
  } catch {
    // localStorage may be unavailable in restricted contexts
  }
  return 'system';
}

function applyMetaTheme(pref: ThemePreference): void {
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (!meta) return;
  meta.setAttribute('content', pref === 'system' ? 'light dark' : pref);
}

/**
 * Manages persisted light/dark/system preference synced to `<meta name="color-scheme">`,
 * following Modern Web Guidance (divergent toggle reverts to system rather than pinning).
 */
export function useTheme() {
  const [preference, setPreferenceState] = useState<ThemePreference>(() =>
    typeof window === 'undefined' ? 'system' : readStoredPreference(),
  );
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(getSystemTheme);

  const resolvedTheme: ResolvedTheme = preference === 'system' ? systemTheme : preference;

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    applyMetaTheme(next);
    try {
      if (next === 'system') {
        window.localStorage.removeItem(STORAGE_KEY);
      } else {
        window.localStorage.setItem(STORAGE_KEY, next);
      }
    } catch {
      // Theme still applies for this session even if persistence fails
    }
  }, []);

  // Two-state quick toggle: switches to the opposite of what is currently rendered.
  // If that matches the OS default, removes the override so it follows system again.
  const toggleTheme = useCallback(() => {
    const currentRendered: ResolvedTheme = preference === 'system' ? getSystemTheme() : preference;
    const target: ResolvedTheme = currentRendered === 'dark' ? 'light' : 'dark';
    const osNow = getSystemTheme();
    if (target === osNow) {
      setPreference('system');
    } else {
      setPreference(target);
    }
  }, [preference, setPreference]);

  useEffect(() => {
    applyMetaTheme(preference);
  }, [preference]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleMediaChange = (e: MediaQueryListEvent) => {
      setSystemTheme(e.matches ? 'dark' : 'light');
    };
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        const next = readStoredPreference();
        setPreferenceState(next);
        applyMetaTheme(next);
      }
    };

    mq.addEventListener('change', handleMediaChange);
    window.addEventListener('storage', handleStorageChange);
    return () => {
      mq.removeEventListener('change', handleMediaChange);
      window.removeEventListener('storage', handleStorageChange);
    };
  }, []);

  return {
    preference,
    systemTheme,
    resolvedTheme,
    setPreference,
    toggleTheme,
  };
}
