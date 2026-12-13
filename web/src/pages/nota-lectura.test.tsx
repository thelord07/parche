/**
 * PARCHE-016 — lectura de notas en la web: índice "En esta nota", enlaces
 * salientes (con los que no existen marcados), botón Copiar del código y
 * tarjeta de vista previa de wikilinks (foco/hover, Esc, caché, Q3, táctil).
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearPreviewCache,
  HOVER_DELAY_MS,
  previewPathFromHref,
} from '../components/wikilink-hovercard.tsx';
import { NotaPage } from './nota.tsx';

const ME = { user: { id: '1', name: 'Joys', email: 'joys@test.dev' }, groups: [] };

const BASE = {
  path: 'docs/fixture.md',
  title: 'Fixture',
  metaPending: false,
  meta: null,
  head: null,
  versions: [],
  backlinks: [],
};

const NOTE = {
  ...BASE,
  toc: [
    { level: 2, text: 'Intro', id: 'h-intro' },
    { level: 3, text: 'Detalle', id: 'h-detalle' },
  ],
  outlinks: [
    { target: 'otra', path: 'docs/otra.md', exists: true },
    { target: 'fantasma', path: null, exists: false },
  ],
  html: [
    '<h2 id="h-intro">Intro</h2>',
    '<p>Ver <a class="wl" href="/g/cya/n/docs/otra.md">otra</a>.</p>',
    '<h3 id="h-detalle">Detalle</h3>',
    '<div class="code-fig"><div class="code-head"><span class="code-lang">ts</span></div>',
    '<pre class="code"><span class="code-gutter" aria-hidden="true">1</span><code>const a = 1;\n</code></pre></div>',
  ].join(''),
};

function mockFetch(note: object, preview?: object) {
  const fn = vi.fn((url: string) => {
    if (url.includes('/api/web/me')) return Promise.resolve({ ok: true, json: async () => ME });
    if (url.includes('/preview')) {
      return Promise.resolve({ ok: true, json: async () => preview ?? {} });
    }
    return Promise.resolve({ ok: true, json: async () => note });
  });
  global.fetch = fn as unknown as typeof fetch;
  return fn;
}

function renderNota() {
  return render(
    <MemoryRouter initialEntries={['/g/cya/n/docs/fixture.md']}>
      <Routes>
        <Route path="/g/:slug/n/*" element={<NotaPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function setHover(canHover: boolean) {
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({
    matches: q.includes('hover: hover') ? canHover : false,
    media: q,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  vi.restoreAllMocks();
  clearPreviewCache();
  setHover(true);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('NotaPage — índice y enlaces (PARCHE-016)', () => {
  it('shows "En esta nota" with the server TOC', async () => {
    mockFetch(NOTE);
    renderNota();
    const navs = await screen.findAllByRole('navigation', { name: 'En esta nota' });
    const side = navs[navs.length - 1] as HTMLElement;
    const links = within(side).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['#h-intro', '#h-detalle']);
    expect(links[1]?.className).toContain('l3');
  });

  it('no headings → no TOC', async () => {
    mockFetch({ ...NOTE, toc: [] });
    renderNota();
    await screen.findByText('Fixture', { selector: 'h1' });
    expect(screen.queryByRole('navigation', { name: 'En esta nota' })).toBeNull();
  });

  it('lists outgoing links and marks the ones that do not exist', async () => {
    mockFetch(NOTE);
    renderNota();
    expect(await screen.findByText('Enlaces salientes · 2')).toBeInTheDocument();
    expect(
      screen.getAllByRole('link', { name: 'otra' }).map((a) => a.getAttribute('href')),
    ).toContain('/g/cya/n/docs/otra.md');
    expect(screen.getByText('fantasma · no existe')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /fantasma/ })).toBeNull();
  });

  it('code blocks get a "Copiar" button that copies plain text', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    mockFetch(NOTE);
    renderNota();
    const btn = await screen.findByRole('button', { name: 'Copiar' });
    fireEvent.click(btn);
    expect(writeText).toHaveBeenCalledWith('const a = 1;\n');
    await waitFor(() => expect(btn.textContent).toBe('Copiado'));
  });
});

describe('Wikilink preview card (PARCHE-016)', () => {
  it('previewPathFromHref only accepts same-origin note links of the group', () => {
    expect(previewPathFromHref('/g/cya/n/docs/a%20b.md', 'cya')).toBe('docs/a b.md');
    expect(previewPathFromHref('/g/otro/n/a.md', 'cya')).toBeNull();
    expect(previewPathFromHref('https://evil.example/g/cya/n/a.md', 'cya')).toBeNull();
    expect(previewPathFromHref('/api/web/g/cya/raw?path=a.md', 'cya')).toBeNull();
  });

  it('keyboard focus shows the card; Esc closes it; the preview is fetched once', async () => {
    const fetchMock = mockFetch(NOTE, {
      path: 'docs/otra.md',
      title: 'Otra nota',
      summary: 'Resumen de otra',
      type: 'decision',
      updatedAt: new Date().toISOString(),
    });
    renderNota();
    await screen.findByText('Fixture', { selector: 'h1' });
    const wl = document.querySelector<HTMLAnchorElement>('.note-article a.wl') as HTMLAnchorElement;

    act(() => {
      wl.focus();
    });
    const card = await screen.findByRole('tooltip');
    expect(within(card).getByText('Otra nota')).toBeInTheDocument();
    expect(within(card).getByText('Resumen de otra')).toBeInTheDocument();
    expect(within(card).getByText('Decisión')).toBeInTheDocument();
    expect(wl.getAttribute('aria-describedby')).toBe(card.id);

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());

    act(() => {
      wl.blur();
      wl.focus();
    });
    await screen.findByRole('tooltip');
    const previewCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes('/preview'));
    expect(previewCalls).toHaveLength(1);
    expect(String(previewCalls[0]?.[0])).toContain('/api/web/g/cya/preview?path=docs%2Fotra.md');
  });

  it('hover waits for the delay before fetching', async () => {
    const fetchMock = mockFetch(NOTE, {
      path: 'docs/otra.md',
      title: 'Otra',
      summary: null,
      type: null,
      updatedAt: null,
    });
    renderNota();
    await screen.findByText('Fixture', { selector: 'h1' });
    const wl = document.querySelector<HTMLAnchorElement>('.note-article a.wl') as HTMLAnchorElement;
    vi.useFakeTimers();
    fireEvent.mouseOver(wl);
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/preview'))).toBe(false);
    act(() => {
      vi.advanceTimersByTime(HOVER_DELAY_MS + 10);
    });
    vi.useRealTimers();
    expect(await screen.findByRole('tooltip')).toBeInTheDocument();
    fireEvent.mouseOut(wl, { relatedTarget: document.body });
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
  });

  it('no hover card on touch-only devices', async () => {
    setHover(false);
    const fetchMock = mockFetch(NOTE, {
      path: 'docs/otra.md',
      title: 'Otra',
      summary: null,
      type: null,
      updatedAt: null,
    });
    renderNota();
    await screen.findByText('Fixture', { selector: 'h1' });
    const wl = document.querySelector<HTMLAnchorElement>('.note-article a.wl') as HTMLAnchorElement;
    fireEvent.mouseOver(wl);
    await new Promise((r) => setTimeout(r, HOVER_DELAY_MS + 50));
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/preview'))).toBe(false);
  });

  it('Q3: shows "contiene posibles secretos" only when the server sends it', async () => {
    mockFetch(NOTE, {
      path: 'docs/otra.md',
      title: 'Con secreto',
      summary: null,
      type: null,
      updatedAt: null,
      secrets: 'open',
    });
    renderNota();
    await screen.findByText('Fixture', { selector: 'h1' });
    const wl = document.querySelector<HTMLAnchorElement>('.note-article a.wl') as HTMLAnchorElement;
    act(() => {
      wl.focus();
    });
    const card = await screen.findByRole('tooltip');
    expect(within(card).getByText('contiene posibles secretos')).toBeInTheDocument();
    expect(within(card).getByText('Con secreto')).toBeInTheDocument();
  });
});
