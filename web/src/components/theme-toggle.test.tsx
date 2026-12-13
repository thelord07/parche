import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { THEME_STORAGE_KEY } from '../lib/theme.ts';
import { ThemeToggle } from './theme-toggle.tsx';

describe('ThemeToggle', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('el aria-label dice a qué tema cambia y alterna al pulsar', async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    render(<ThemeToggle />);
    const btn = screen.getByRole('button', { name: 'Cambiar a tema claro' });
    await userEvent.click(btn);
    expect(screen.getByRole('button', { name: 'Cambiar a tema oscuro' })).toBeInTheDocument();
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });
});
