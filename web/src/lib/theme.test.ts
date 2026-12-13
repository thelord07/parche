import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyTheme,
  getInitialTheme,
  readStoredTheme,
  storeTheme,
  systemTheme,
  THEME_STORAGE_KEY,
  useTheme,
} from './theme.ts';

type Listener = (e: { matches: boolean }) => void;

function mockMatchMedia(matchesLight: boolean) {
  const listeners: Listener[] = [];
  const mql = {
    matches: matchesLight,
    addEventListener: (_: string, l: Listener) => listeners.push(l),
    removeEventListener: (_: string, l: Listener) => {
      const i = listeners.indexOf(l);
      if (i >= 0) listeners.splice(i, 1);
    },
  };
  window.matchMedia = vi.fn().mockReturnValue(mql) as unknown as typeof window.matchMedia;
  return {
    fire(light: boolean) {
      mql.matches = light;
      for (const l of [...listeners]) l({ matches: light });
    },
    listeners,
  };
}

describe('theme', () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    vi.restoreAllMocks();
  });

  it('usa la clave parche-theme y solo acepta light/dark', () => {
    expect(THEME_STORAGE_KEY).toBe('parche-theme');
    window.localStorage.setItem(THEME_STORAGE_KEY, 'sepia');
    expect(readStoredTheme()).toBeNull();
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    expect(readStoredTheme()).toBe('light');
  });

  it('sin elección guardada sigue a prefers-color-scheme', () => {
    mockMatchMedia(true);
    expect(systemTheme()).toBe('light');
    expect(getInitialTheme()).toBe('light');
    mockMatchMedia(false);
    expect(getInitialTheme()).toBe('dark');
  });

  it('la elección guardada gana sobre el sistema', () => {
    mockMatchMedia(true);
    storeTheme('dark');
    expect(getInitialTheme()).toBe('dark');
  });

  it('sin matchMedia cae en oscuro sin lanzar', () => {
    window.matchMedia = undefined as unknown as typeof window.matchMedia;
    expect(systemTheme()).toBe('dark');
  });

  it('si localStorage lanza, no rompe: lee null y guardar devuelve false', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceeded');
    });
    expect(readStoredTheme()).toBeNull();
    expect(storeTheme('light')).toBe(false);
  });

  it('applyTheme pone data-theme en <html>', () => {
    applyTheme('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('useTheme alterna, persiste y aplica', () => {
    mockMatchMedia(false);
    const { result } = renderHook(() => useTheme());
    expect(result.current.theme).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    act(() => result.current.toggle());
    expect(result.current.theme).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('useTheme reacciona al cambio del sistema solo mientras no hay elección guardada', () => {
    const mm = mockMatchMedia(false);
    const { result } = renderHook(() => useTheme());
    act(() => mm.fire(true));
    expect(result.current.theme).toBe('light');
    act(() => result.current.toggle()); // guarda 'dark'
    act(() => mm.fire(true));
    expect(result.current.theme).toBe('dark');
  });

  it('el script de arranque (public/theme-init.js) usa la misma clave', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(__dirname, '../../public/theme-init.js'), 'utf8');
    expect(src).toContain(`'${THEME_STORAGE_KEY}'`);
    expect(src).toContain('prefers-color-scheme: light');
  });
});
