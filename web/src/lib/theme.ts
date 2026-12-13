/**
 * Tema claro/oscuro (PARCHE-015).
 *
 * - Sin elección guardada se sigue a `prefers-color-scheme`, y se reacciona si
 *   el sistema cambia mientras tanto.
 * - El botón del shell alterna claro/oscuro y guarda la elección en
 *   localStorage. Todo acceso a localStorage va en try/catch: si falla (modo
 *   privado, cuota, política), se sigue al sistema y nada se rompe.
 * - `public/theme-init.js` aplica el mismo cálculo antes del primer render
 *   (archivo externo por la CSP `script-src 'self'`); mantener ambos en línea.
 */
import { useCallback, useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'parche-theme';

const LIGHT_QUERY = '(prefers-color-scheme: light)';

function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark';
}

/** La elección guardada, o null si no hay o si localStorage no está disponible. */
export function readStoredTheme(): Theme | null {
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isTheme(value) ? value : null;
  } catch {
    return null;
  }
}

/** Guarda la elección. Devuelve false si localStorage falló (no lanza). */
export function storeTheme(theme: Theme): boolean {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    return true;
  } catch {
    return false;
  }
}

/** El tema del sistema; oscuro si matchMedia no existe. */
export function systemTheme(): Theme {
  try {
    return window.matchMedia(LIGHT_QUERY).matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function getInitialTheme(): Theme {
  return readStoredTheme() ?? systemTheme();
}

export function applyTheme(theme: Theme): void {
  document.documentElement.setAttribute('data-theme', theme);
}

/**
 * Estado del tema para el botón del shell. `toggle` alterna y persiste; sin
 * elección guardada, sigue al sistema en vivo.
 */
export function useTheme(): { theme: Theme; toggle: () => void } {
  const [theme, setTheme] = useState<Theme>(getInitialTheme);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    let mql: MediaQueryList;
    try {
      mql = window.matchMedia(LIGHT_QUERY);
    } catch {
      return;
    }
    const onChange = (e: MediaQueryListEvent) => {
      if (readStoredTheme() === null) setTheme(e.matches ? 'light' : 'dark');
    };
    mql.addEventListener?.('change', onChange);
    return () => mql.removeEventListener?.('change', onChange);
  }, []);

  const toggle = useCallback(() => {
    setTheme((prev) => {
      const next: Theme = prev === 'dark' ? 'light' : 'dark';
      storeTheme(next);
      return next;
    });
  }, []);

  return { theme, toggle };
}
