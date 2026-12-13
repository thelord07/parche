import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell, type AppShellProps, toShellMe } from './app-shell.tsx';

function renderShell(props: Partial<AppShellProps> = {}) {
  return render(
    <MemoryRouter>
      <AppShell slug="cya" groupName="CyA" current="resumen" {...props}>
        <p>contenido</p>
      </AppShell>
    </MemoryRouter>,
  );
}

function sideNav() {
  return screen.getByRole('navigation', { name: 'Secciones' });
}

describe('AppShell — navegación con destinos reales', () => {
  beforeEach(() => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ path: '', items: [] }),
    }) as unknown as typeof fetch;
  });

  it('Resumen y Miembros apuntan a rutas reales del grupo', () => {
    renderShell();
    const nav = sideNav();
    expect(within(nav).getByRole('link', { name: /resumen/i })).toHaveAttribute('href', '/g/cya');
    expect(within(nav).getByRole('link', { name: /miembros/i })).toHaveAttribute(
      'href',
      '/g/cya/miembros',
    );
  });

  it('marca la sección actual con aria-current', () => {
    renderShell({ current: 'miembros' });
    expect(within(sideNav()).getByRole('link', { name: /miembros/i })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('sin conteo de secretos, "Seguridad" no aparece (ni para owner)', () => {
    renderShell({ role: 'owner' });
    expect(within(sideNav()).queryByText('Seguridad')).not.toBeInTheDocument();
  });

  it('"Seguridad" aparece con el conteo real para owner/admin', () => {
    renderShell({ role: 'admin', securityCount: 3 });
    const link = within(sideNav()).getByRole('link', { name: /seguridad/i });
    expect(link).toHaveAttribute('href', '/g/cya#seguridad');
    expect(link).toHaveTextContent('3');
  });

  it('editor/reader nunca ven "Seguridad", aunque llegue un conteo', () => {
    renderShell({ role: 'editor', securityCount: 3 });
    expect(within(sideNav()).queryByText('Seguridad')).not.toBeInTheDocument();
  });

  it('"Conflictos" solo con conflictos > 0, con su número', () => {
    const { unmount } = renderShell({ conflicts: 0 });
    expect(within(sideNav()).queryByText('Conflictos')).not.toBeInTheDocument();
    unmount();
    renderShell({ conflicts: 2 });
    const link = within(sideNav()).getByRole('link', { name: /conflictos/i });
    expect(link).toHaveAttribute('href', '/g/cya#conflictos');
    expect(link).toHaveTextContent('2');
  });

  it('"Temas" solo si la API devolvió temas, y sin enlazar a una ruta inexistente', () => {
    const { unmount } = renderShell({ topics: [] });
    expect(screen.queryByRole('region', { name: 'Temas' })).not.toBeInTheDocument();
    unmount();
    renderShell({ topics: [{ tag: 'tema/auth', count: 4 }] });
    const temas = screen.getByRole('region', { name: 'Temas' });
    expect(within(temas).getByText('tema/auth')).toBeInTheDocument();
    expect(within(temas).queryByRole('link')).not.toBeInTheDocument();
  });

  it('el selector de grupo lleva a Inicio solo con más de un grupo', () => {
    const { unmount } = renderShell({ groupCount: 1 });
    expect(screen.queryByRole('link', { name: /cambiar de parche|CyA/ })).toBeNull();
    unmount();
    renderShell({ groupCount: 3 });
    expect(screen.getByTitle('Cambiar de parche')).toHaveAttribute('href', '/');
  });

  it('"Invitar" en la barra superior solo para owner/admin', () => {
    const { unmount } = renderShell({ role: 'reader' });
    expect(screen.queryByRole('link', { name: /invitar/i })).not.toBeInTheDocument();
    unmount();
    renderShell({ role: 'owner' });
    expect(screen.getByRole('link', { name: /invitar/i })).toHaveAttribute(
      'href',
      '/g/cya/invitar',
    );
  });

  it('el pie muestra al usuario y el botón de tema', () => {
    renderShell({ user: { email: 'qa@parche.test' } });
    expect(screen.getByText('qa@parche.test')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /cambiar a tema/i })).toBeInTheDocument();
  });

  it('showVault={false} no monta el árbol ni pide /tree', () => {
    renderShell({ showVault: false });
    expect(screen.queryByRole('region', { name: 'Vault' })).not.toBeInTheDocument();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('migas: el grupo enlaza al resumen cuando hay migas más profundas', () => {
    renderShell({ current: 'miembros', crumbs: [{ label: 'Miembros' }] });
    const crumbs = screen.getByRole('navigation', { name: 'Migas' });
    expect(within(crumbs).getByRole('link', { name: 'CyA' })).toHaveAttribute('href', '/g/cya');
    expect(within(crumbs).getByText('Miembros')).toBeInTheDocument();
  });
});

describe('AppShell — panel móvil', () => {
  beforeEach(() => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ path: '', items: [] }),
    }) as unknown as typeof fetch;
  });

  it('abre como diálogo modal, enfoca dentro y Esc lo cierra devolviendo el foco', async () => {
    renderShell({ user: { email: 'qa@parche.test' } });
    const menu = screen.getByRole('button', { name: 'Abrir menú' });
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await userEvent.click(menu);
    const dialog = screen.getByRole('dialog', { name: 'Navegación del parche' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    expect(dialog.contains(document.activeElement)).toBe(true);

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(menu);
  });

  it('atrapa el foco: Tab desde el último vuelve al primero y Shift+Tab al revés', async () => {
    renderShell({ user: { email: 'qa@parche.test' } });
    await userEvent.click(screen.getByRole('button', { name: 'Abrir menú' }));
    const dialog = screen.getByRole('dialog');
    const focusables = Array.from(
      dialog.querySelectorAll<HTMLElement>('a[href], button:not([disabled])'),
    );
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (!first || !last) throw new Error('sin enfocables');

    last.focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(first);

    first.focus();
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(last);
  });

  it('el botón "Cerrar menú" y el fondo cierran el panel', async () => {
    const { container } = renderShell();
    await userEvent.click(screen.getByRole('button', { name: 'Abrir menú' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar menú' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Abrir menú' }));
    const scrim = container.querySelector('.drawer-scrim');
    if (!scrim) throw new Error('sin fondo');
    await userEvent.click(scrim);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('navegar desde el panel lo cierra', async () => {
    renderShell();
    await userEvent.click(screen.getByRole('button', { name: 'Abrir menú' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('link', { name: /miembros/i }),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('toShellMe', () => {
  it('toma el grupo del slug y cuenta los grupos', () => {
    const me = toShellMe(
      {
        user: { email: 'a@b.c', name: 'A' },
        groups: [
          { slug: 'cya', name: 'CyA', role: 'owner' },
          { slug: 'x', name: 'X', role: 'reader' },
        ],
      },
      'cya',
    );
    expect(me).toEqual({
      user: { email: 'a@b.c', name: 'A' },
      groupCount: 2,
      group: { name: 'CyA', role: 'owner' },
    });
  });

  it('tolera respuestas sin groups', () => {
    expect(toShellMe({ user: { email: 'a@b.c' } }, 'cya').groupCount).toBe(0);
  });
});
