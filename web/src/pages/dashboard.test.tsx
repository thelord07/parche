import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardPage } from './dashboard.tsx';

const ME = { user: { id: '1', name: 'Joys', email: 'joys@test.dev' }, groups: [] };

const SUMMARY = {
  group: { slug: 'cya', name: 'CYA', role: 'owner' },
  notes: 5,
  folders: 2,
  conflicts: 0,
  lastChangeAt: new Date().toISOString(),
  members: [{ name: 'Joys', email: 'joys@test.dev', role: 'owner' }],
};

const ACTIVITY = { events: [], hasMore: false, nextBefore: null };
const TOPICS = { nodes: [] };
const TREE = { path: '', items: [] };
const EMPTY_SECRETS = {
  open: { count: 0, items: [], hasMore: false, total: 0 },
  pendingRotation: { count: 0, items: [], hasMore: false, total: 0 },
  dismissed: { count: 0, items: [], hasMore: false, total: 0 },
};

function renderDashboard() {
  return render(
    <MemoryRouter initialEntries={['/g/cya']}>
      <Routes>
        <Route path="/g/:slug" element={<DashboardPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('DashboardPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  function mockFetch(overrides: { summary?: unknown; activity?: unknown } = {}) {
    const summary = overrides.summary ?? SUMMARY;
    const activity = overrides.activity ?? ACTIVITY;
    global.fetch = vi.fn().mockImplementation((url: string) => {
      let response: unknown = TREE;
      if (url.includes('/me')) response = ME;
      else if (url.includes('/summary')) response = summary;
      else if (url.includes('/activity')) response = activity;
      else if (url.includes('/topics')) response = TOPICS;
      else if (url.includes('/secrets')) response = EMPTY_SECRETS;
      else if (url.includes('/tree')) response = TREE;
      return Promise.resolve({ ok: true, json: async () => response });
    });
  }

  it('renders group name after loading', async () => {
    mockFetch();
    renderDashboard();
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('CYA'));
  });

  it('renders Miembros link pointing to /g/:slug/miembros (B-FE5)', async () => {
    mockFetch();
    renderDashboard();
    await waitFor(() => screen.getByRole('heading', { level: 1 }));
    // The Miembros link is visible for all roles (read access)
    const miembrosLink = screen.getByRole('link', { name: /miembros/i });
    expect(miembrosLink).toBeInTheDocument();
    expect(miembrosLink).toHaveAttribute('href', '/g/cya/miembros');
  });

  it('shows conflict pill when conflicts > 0', async () => {
    const summaryWithConflict = { ...SUMMARY, conflicts: 2 };
    mockFetch({ summary: summaryWithConflict });
    renderDashboard();
    // Both hero badge and main banner show "conflictos" — use getAllByText
    await waitFor(() => expect(screen.getAllByText(/2 conflictos/i).length).toBeGreaterThan(0));
  });

  it('does NOT show conflict pill when conflicts === 0', async () => {
    mockFetch();
    renderDashboard();
    await waitFor(() => screen.getByRole('heading', { level: 1 }));
    expect(screen.queryByText(/conflicto/i)).not.toBeInTheDocument();
  });

  it('shows empty activity when no events', async () => {
    mockFetch();
    renderDashboard();
    await waitFor(() => expect(screen.getByText(/sin actividad/i)).toBeInTheDocument());
  });

  it('shows "Ver más" button when hasMore is true and loads more on click', async () => {
    const event1 = {
      seq: 2,
      path: 'auth/flujo.md',
      verb: 'guardó',
      hash: 'abc1234',
      hashCorto: 'abc1234',
      user: { name: 'Joys', email: 'joys@test.dev' },
      deviceLabel: 'mi-mac',
      at: new Date().toISOString(),
    };
    const event2 = {
      seq: 1,
      path: 'db/schema.md',
      verb: 'creó',
      hash: 'def5678',
      hashCorto: 'def5678',
      user: { name: 'Joys', email: 'joys@test.dev' },
      deviceLabel: 'mi-mac',
      at: new Date(Date.now() - 86400000).toISOString(),
    };

    const activityPage1 = { events: [event1], hasMore: true, nextBefore: 2 };
    const activityPage2 = { events: [event2], hasMore: false, nextBefore: null };

    // URL-based routing so call order doesn't matter
    let activityCallCount = 0;
    global.fetch = vi.fn().mockImplementation((url: string) => {
      let response: unknown = TREE;
      if (url.includes('/me')) response = ME;
      else if (url.includes('/summary')) response = SUMMARY;
      else if (url.includes('/activity')) {
        response = activityCallCount === 0 ? activityPage1 : activityPage2;
        activityCallCount++;
      } else if (url.includes('/topics')) response = TOPICS;
      else if (url.includes('/secrets')) response = EMPTY_SECRETS;
      else if (url.includes('/tree')) response = TREE;
      return Promise.resolve({ ok: true, json: async () => response });
    });

    renderDashboard();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /ver más/i })).toBeInTheDocument(),
    );

    await userEvent.click(screen.getByRole('button', { name: /ver más/i }));

    // The path appears as code in the activity row
    await waitFor(() => expect(screen.getByText('db/schema.md')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /ver más/i })).not.toBeInTheDocument();
  });

  // ---------------------------------------------------------------------------
  // PARCHE-012/014 — secrets banner: agrupación por nota, descartes, ignorados
  // ---------------------------------------------------------------------------

  const FOUR_FINDINGS_ONE_NOTE_SECRETS = {
    open: {
      count: 1,
      items: [
        {
          id: 1,
          path: 'plans/dummies-qa.md',
          kind: 'aws-access-key',
          since: new Date().toISOString(),
        },
        {
          id: 2,
          path: 'plans/dummies-qa.md',
          kind: 'aws-access-key',
          since: new Date().toISOString(),
        },
        {
          id: 3,
          path: 'plans/dummies-qa.md',
          kind: 'openai-key',
          since: new Date().toISOString(),
        },
        {
          id: 4,
          path: 'plans/dummies-qa.md',
          kind: 'openai-key',
          since: new Date().toISOString(),
        },
      ],
      hasMore: false,
      total: 4,
    },
    pendingRotation: { count: 0, items: [], hasMore: false, total: 0 },
    dismissed: { count: 0, items: [], hasMore: false, total: 0 },
  };

  function mockFetchWithSecrets(role: string, secrets: unknown) {
    const getSecretsSpy = vi.fn().mockImplementation((url: string) => {
      let response: unknown = TREE;
      if (url.includes('/me')) response = ME;
      else if (url.includes('/summary'))
        response = { ...SUMMARY, group: { ...SUMMARY.group, role } };
      else if (url.includes('/activity')) response = ACTIVITY;
      else if (url.includes('/topics')) response = TOPICS;
      else if (url.includes('/secrets')) {
        response = secrets;
      } else if (url.includes('/tree')) response = TREE;
      return Promise.resolve({ ok: true, json: async () => response });
    });
    global.fetch = getSecretsSpy;
    return getSecretsSpy;
  }

  it('matrix 7 — groups by note and the title reads "N notas · M hallazgos"', async () => {
    mockFetchWithSecrets('owner', FOUR_FINDINGS_ONE_NOTE_SECRETS);
    renderDashboard();
    await waitFor(() => expect(screen.getByText(/1 nota · 4 hallazgos/i)).toBeInTheDocument());
    // One grouped row, not four: the path + per-kind counts appear once as the summary.
    expect(
      screen.getByText(/plans\/dummies-qa\.md.*aws-access-key ×2.*openai-key ×2/),
    ).toBeInTheDocument();
    expect(screen.getByText(/rota la credencial/i)).toBeInTheDocument();
  });

  it('expanding the note row shows each individual finding (kind + date)', async () => {
    mockFetchWithSecrets('owner', FOUR_FINDINGS_ONE_NOTE_SECRETS);
    renderDashboard();
    await waitFor(() => expect(screen.getByText(/1 nota · 4 hallazgos/i)).toBeInTheDocument());
    const summary = screen.getByText(/plans\/dummies-qa\.md/);
    await userEvent.click(summary);
    // 4 "No es un secreto" buttons for the 4 individual findings, plus 1 for the whole note.
    const perFindingButtons = screen.getAllByRole('button', { name: /^no es un secreto$/i });
    expect(perFindingButtons).toHaveLength(4);
  });

  it('admin → the banner appears too', async () => {
    mockFetchWithSecrets('admin', FOUR_FINDINGS_ONE_NOTE_SECRETS);
    renderDashboard();
    await waitFor(() => expect(screen.getByText(/1 nota · 4 hallazgos/i)).toBeInTheDocument());
  });

  it('editor → no banner, and /secrets is never fetched', async () => {
    const spy = mockFetchWithSecrets('editor', FOUR_FINDINGS_ONE_NOTE_SECRETS);
    renderDashboard();
    await waitFor(() => screen.getByRole('heading', { level: 1 }));
    expect(screen.queryByText(/hallazgos/i)).not.toBeInTheDocument();
    const calledSecrets = spy.mock.calls.some((c) => String(c[0]).includes('/secrets'));
    expect(calledSecrets).toBe(false);
  });

  it('reader → no banner, and /secrets is never fetched', async () => {
    const spy = mockFetchWithSecrets('reader', FOUR_FINDINGS_ONE_NOTE_SECRETS);
    renderDashboard();
    await waitFor(() => screen.getByRole('heading', { level: 1 }));
    expect(screen.queryByText(/hallazgos/i)).not.toBeInTheDocument();
    const calledSecrets = spy.mock.calls.some((c) => String(c[0]).includes('/secrets'));
    expect(calledSecrets).toBe(false);
  });

  it('the rendered DOM never contains a fingerprint-looking value', async () => {
    mockFetchWithSecrets('owner', FOUR_FINDINGS_ONE_NOTE_SECRETS);
    const { container } = renderDashboard();
    await waitFor(() => expect(screen.getByText(/1 nota · 4 hallazgos/i)).toBeInTheDocument());
    expect(container.innerHTML).not.toMatch(/\bfingerprint\b/i);
    expect(container.innerHTML).not.toMatch(/"line":/);
  });

  it('S5/B.4 — open findings never show "Ya roté la credencial" (ack removed from open)', async () => {
    mockFetchWithSecrets('owner', FOUR_FINDINGS_ONE_NOTE_SECRETS);
    renderDashboard();
    await waitFor(() => expect(screen.getByText(/1 nota · 4 hallazgos/i)).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /ya roté/i })).not.toBeInTheDocument();
  });

  it('pendingRotation block shows "Pendiente rotar credencial" and has ack buttons', async () => {
    const secrets = {
      open: { count: 0, items: [], hasMore: false, total: 0 },
      pendingRotation: {
        count: 1,
        items: [
          { id: 3, path: 'rotated.md', kind: 'aws-access-key', since: new Date().toISOString() },
        ],
        hasMore: false,
        total: 1,
      },
      dismissed: { count: 0, items: [], hasMore: false, total: 0 },
    };
    mockFetchWithSecrets('owner', secrets);
    renderDashboard();
    await waitFor(() =>
      expect(screen.getByText(/pendiente rotar credencial/i)).toBeInTheDocument(),
    );
    await userEvent.click(screen.getByText(/rotated\.md/));
    expect(screen.getByRole('button', { name: /ya roté la credencial/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /ya roté todas/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^no es un secreto$/i })).toBeInTheDocument();
  });

  it('D.3 — "Ya roté todas" dispara N POSTs de ack secuenciales, uno por hallazgo de la nota', async () => {
    const THREE_PENDING_SECRETS = {
      open: { count: 0, items: [], hasMore: false, total: 0 },
      pendingRotation: {
        count: 3,
        items: [
          { id: 10, path: 'rotated.md', kind: 'aws-access-key', since: new Date().toISOString() },
          { id: 11, path: 'rotated.md', kind: 'openai-key', since: new Date().toISOString() },
          { id: 12, path: 'rotated.md', kind: 'parche-token', since: new Date().toISOString() },
        ],
        hasMore: false,
        total: 3,
      },
      dismissed: { count: 0, items: [], hasMore: false, total: 0 },
    };
    const ackedIds: number[] = [];
    global.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      let response: unknown = TREE;
      if (url.includes('/me')) response = ME;
      else if (url.includes('/summary'))
        response = { ...SUMMARY, group: { ...SUMMARY.group, role: 'owner' } };
      else if (url.includes('/activity')) response = ACTIVITY;
      else if (url.includes('/topics')) response = TOPICS;
      else if (/\/secrets\/\d+\/ack$/.test(url)) {
        const match = /\/secrets\/(\d+)\/ack$/.exec(url);
        ackedIds.push(Number(match![1]));
        return Promise.resolve({ ok: true, json: async () => ({ ok: true }) });
      } else if (url.includes('/secrets')) response = THREE_PENDING_SECRETS;
      else if (url.includes('/tree')) response = TREE;
      return Promise.resolve({ ok: true, json: async () => response });
    });

    renderDashboard();
    await waitFor(() =>
      expect(screen.getByText(/pendiente rotar credencial/i)).toBeInTheDocument(),
    );
    await userEvent.click(screen.getByText(/rotated\.md/));
    await userEvent.click(screen.getByRole('button', { name: /ya roté todas/i }));

    await waitFor(() => expect(ackedIds).toEqual([10, 11, 12]));
  });

  it('D.3 — "Ya roté todas" se detiene en un 429 a mitad de camino y muestra el progreso parcial', async () => {
    const THREE_PENDING_SECRETS = {
      open: { count: 0, items: [], hasMore: false, total: 0 },
      pendingRotation: {
        count: 3,
        items: [
          { id: 20, path: 'rotated.md', kind: 'aws-access-key', since: new Date().toISOString() },
          { id: 21, path: 'rotated.md', kind: 'openai-key', since: new Date().toISOString() },
          { id: 22, path: 'rotated.md', kind: 'parche-token', since: new Date().toISOString() },
        ],
        hasMore: false,
        total: 3,
      },
      dismissed: { count: 0, items: [], hasMore: false, total: 0 },
    };
    let ackCallCount = 0;
    global.fetch = vi.fn().mockImplementation((url: string) => {
      let response: unknown = TREE;
      if (url.includes('/me')) response = ME;
      else if (url.includes('/summary'))
        response = { ...SUMMARY, group: { ...SUMMARY.group, role: 'owner' } };
      else if (url.includes('/activity')) response = ACTIVITY;
      else if (url.includes('/topics')) response = TOPICS;
      else if (/\/secrets\/\d+\/ack$/.test(url)) {
        ackCallCount++;
        if (ackCallCount === 2) {
          return Promise.resolve({
            ok: false,
            status: 429,
            json: async () => ({ error: 'rate_limited' }),
          });
        }
        return Promise.resolve({ ok: true, json: async () => ({ ok: true }) });
      } else if (url.includes('/secrets')) response = THREE_PENDING_SECRETS;
      else if (url.includes('/tree')) response = TREE;
      return Promise.resolve({ ok: true, json: async () => response });
    });

    renderDashboard();
    await waitFor(() =>
      expect(screen.getByText(/pendiente rotar credencial/i)).toBeInTheDocument(),
    );
    await userEvent.click(screen.getByText(/rotated\.md/));
    await userEvent.click(screen.getByRole('button', { name: /ya roté todas/i }));

    await waitFor(() =>
      expect(
        screen.getByText(/se marcaron 1 de 3\. espera un momento y vuelve a intentarlo\./i),
      ).toBeInTheDocument(),
    );
    expect(ackCallCount).toBe(2);
  });

  it('shows "y N más…" with the exact remaining count when a list is truncated', async () => {
    const secrets = {
      open: {
        count: 1,
        items: [
          { id: 1, path: 'leak.md', kind: 'aws-access-key', since: new Date().toISOString() },
        ],
        hasMore: true,
        total: 5,
      },
      pendingRotation: { count: 0, items: [], hasMore: false, total: 0 },
      dismissed: { count: 0, items: [], hasMore: false, total: 0 },
    };
    mockFetchWithSecrets('owner', secrets);
    renderDashboard();
    // total (5) - items shown (1) = 4 hidden.
    await waitFor(() => expect(screen.getByText(/y 4 más…/i)).toBeInTheDocument());
  });

  it('matrix 7 (ronda 2) — with open.hasMore the per-note bulk dismiss is disabled, with a notice', async () => {
    const secrets = {
      open: {
        count: 1,
        items: [
          { id: 1, path: 'leak.md', kind: 'aws-access-key', since: new Date().toISOString() },
        ],
        hasMore: true,
        total: 5,
      },
      pendingRotation: { count: 0, items: [], hasMore: false, total: 0 },
      dismissed: { count: 0, items: [], hasMore: false, total: 0 },
    };
    mockFetchWithSecrets('owner', secrets);
    renderDashboard();
    await waitFor(() => expect(screen.getByText(/y 4 más…/i)).toBeInTheDocument());
    expect(screen.getByText(/hay más hallazgos de los que se muestran/i)).toBeInTheDocument();
    const bulkBtn = screen.getByRole('button', { name: /no es un secreto \(en toda la nota\)/i });
    expect(bulkBtn).toBeDisabled();
  });

  // ---------------------------------------------------------------------------
  // Matrix 7 — dismiss dialog + Ignorados + Deshacer + keyboard
  // ---------------------------------------------------------------------------

  const ONE_FINDING_SECRETS = {
    open: {
      count: 1,
      items: [{ id: 42, path: 'leak.md', kind: 'aws-access-key', since: new Date().toISOString() }],
      hasMore: false,
      total: 1,
    },
    pendingRotation: { count: 0, items: [], hasMore: false, total: 0 },
    dismissed: { count: 0, items: [], hasMore: false, total: 0 },
  };

  function mockFetchForDismiss(options: {
    secretsSequence: unknown[];
    dismissResponse?: unknown;
    dismissStatus?: number;
  }) {
    let getSecretsCallCount = 0;
    const dismissCalls: Array<{ id: string; body: unknown }> = [];
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      const dismissMatch = /\/secrets\/(\d+)\/dismiss$/.exec(url);
      if (dismissMatch) {
        dismissCalls.push({ id: dismissMatch[1]!, body: JSON.parse(String(init?.body ?? '{}')) });
        const status = options.dismissStatus ?? 200;
        if (status !== 200) {
          return Promise.resolve({
            ok: false,
            status,
            json: async () => ({ error: status === 429 ? 'rate_limited' : 'secret_in_note' }),
          });
        }
        return Promise.resolve({
          ok: true,
          json: async () =>
            options.dismissResponse ?? {
              dismissalId: 100,
              reason: 'dummy',
              alreadyDismissed: false,
              ok: true,
            },
        });
      }
      let response: unknown = TREE;
      if (url.includes('/me')) response = ME;
      else if (url.includes('/summary')) response = SUMMARY;
      else if (url.includes('/activity')) response = ACTIVITY;
      else if (url.includes('/topics')) response = TOPICS;
      else if (url.includes('/secrets')) {
        response =
          options.secretsSequence[
            Math.min(getSecretsCallCount, options.secretsSequence.length - 1)
          ];
        getSecretsCallCount++;
      } else if (url.includes('/tree')) response = TREE;
      return Promise.resolve({ ok: true, json: async () => response });
    });
    global.fetch = fetchMock;
    return { fetchMock, dismissCalls };
  }

  it('dismiss dialog: "No es un secreto" on a finding opens an accessible dialog and submits', async () => {
    const afterDismiss = {
      open: { count: 0, items: [], hasMore: false, total: 0 },
      pendingRotation: { count: 0, items: [], hasMore: false, total: 0 },
      dismissed: {
        count: 1,
        items: [
          {
            dismissalId: 100,
            kind: 'aws-access-key',
            reason: 'dummy',
            note: null,
            by: 'Joys',
            byFormerMember: false,
            at: new Date().toISOString(),
            paths: ['leak.md'],
            morePaths: 0,
          },
        ],
        hasMore: false,
        total: 1,
      },
    };
    mockFetchForDismiss({ secretsSequence: [ONE_FINDING_SECRETS, afterDismiss] });
    renderDashboard();
    await waitFor(() => expect(screen.getByText(/leak\.md/)).toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: /^no es un secreto$/i }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAttribute('aria-labelledby');
    expect(within(dialog).getByRole('radiogroup')).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('radio', { name: /de juguete/i }));
    await userEvent.click(within(dialog).getByRole('button', { name: /confirmar/i }));

    // The finding leaves `open` (the "N notas · M hallazgos" banner disappears) —
    // the path can legitimately still show up inside "Ignorados", so assert on
    // the open-specific title rather than on the bare path text.
    await waitFor(() => expect(screen.queryByText(/hallazgos$/i)).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByText(/ignorados \(1\)/i)).toBeInTheDocument());
  });

  it('dismiss dialog is keyboard operable: Esc closes and focus returns to the trigger', async () => {
    mockFetchForDismiss({ secretsSequence: [ONE_FINDING_SECRETS] });
    renderDashboard();
    await waitFor(() => expect(screen.getByText(/leak\.md/)).toBeInTheDocument());

    const trigger = screen.getByRole('button', { name: /^no es un secreto$/i });
    trigger.focus();
    await userEvent.click(trigger);

    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(document.activeElement).toBe(trigger);
  });

  it('429 on the first POST of a bulk "en toda la nota" dismiss stops and reports partial progress', async () => {
    const fourFindingsOneNote = {
      open: {
        count: 1,
        items: [
          { id: 1, path: 'dummies.md', kind: 'aws-access-key', since: new Date().toISOString() },
          { id: 2, path: 'dummies.md', kind: 'aws-access-key', since: new Date().toISOString() },
        ],
        hasMore: false,
        total: 2,
      },
      pendingRotation: { count: 0, items: [], hasMore: false, total: 0 },
      dismissed: { count: 0, items: [], hasMore: false, total: 0 },
    };
    let dismissCallCount = 0;
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (/\/dismiss$/.test(url)) {
        dismissCallCount++;
        if (dismissCallCount === 1) {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              dismissalId: 1,
              reason: 'dummy',
              alreadyDismissed: false,
              ok: true,
            }),
          });
        }
        return Promise.resolve({
          ok: false,
          status: 429,
          json: async () => ({ error: 'rate_limited' }),
        });
      }
      let response: unknown = TREE;
      if (url.includes('/me')) response = ME;
      else if (url.includes('/summary')) response = SUMMARY;
      else if (url.includes('/activity')) response = ACTIVITY;
      else if (url.includes('/topics')) response = TOPICS;
      else if (url.includes('/secrets')) response = fourFindingsOneNote;
      else if (url.includes('/tree')) response = TREE;
      return Promise.resolve({ ok: true, json: async () => response });
    });

    renderDashboard();
    await waitFor(() => expect(screen.getByText(/1 nota · 2 hallazgos/i)).toBeInTheDocument());

    await userEvent.click(
      screen.getByRole('button', { name: /no es un secreto \(en toda la nota\)/i }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: /confirmar/i }));

    await waitFor(() =>
      expect(within(dialog).getByText(/se descartaron 1 de 2/i)).toBeInTheDocument(),
    );
    // Only 2 POSTs went out — it stopped on the 429, never hammered further.
    expect(dismissCallCount).toBe(2);
  });

  it('matrix 7b — "No es un secreto" on a Pendiente-rotar finding moves it to Ignorados, not to "ya roté"', async () => {
    const pendingSecrets = {
      open: { count: 0, items: [], hasMore: false, total: 0 },
      pendingRotation: {
        count: 1,
        items: [
          {
            id: 9,
            path: 'credencial-rotada.md',
            kind: 'aws-access-key',
            since: new Date().toISOString(),
          },
        ],
        hasMore: false,
        total: 1,
      },
      dismissed: { count: 0, items: [], hasMore: false, total: 0 },
    };
    const afterDismiss = {
      open: { count: 0, items: [], hasMore: false, total: 0 },
      pendingRotation: { count: 0, items: [], hasMore: false, total: 0 },
      dismissed: {
        count: 1,
        items: [
          {
            dismissalId: 55,
            kind: 'aws-access-key',
            reason: 'false_positive',
            note: null,
            by: 'Joys',
            byFormerMember: false,
            at: new Date().toISOString(),
            paths: ['credencial-rotada.md'],
            morePaths: 0,
          },
        ],
        hasMore: false,
        total: 1,
      },
    };
    const { dismissCalls } = mockFetchForDismiss({
      secretsSequence: [pendingSecrets, afterDismiss],
      dismissResponse: {
        dismissalId: 55,
        reason: 'false_positive',
        alreadyDismissed: false,
        ok: true,
      },
    });
    renderDashboard();
    await waitFor(() =>
      expect(screen.getByText(/pendiente rotar credencial/i)).toBeInTheDocument(),
    );
    await userEvent.click(screen.getByText(/credencial-rotada\.md/));

    await userEvent.click(screen.getByRole('button', { name: /^no es un secreto$/i }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('radio', { name: /falso positivo/i }));
    await userEvent.click(within(dialog).getByRole('button', { name: /confirmar/i }));

    // Leaves "Pendiente rotar credencial" (the path can legitimately still show
    // up inside "Ignorados", so assert on the banner title, not the bare path).
    await waitFor(() =>
      expect(screen.queryByText(/pendiente rotar credencial/i)).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(screen.getByText(/ignorados \(1\)/i)).toBeInTheDocument());
    // never an ack call for this finding — it went straight to dismiss.
    expect(dismissCalls).toHaveLength(1);
  });

  it('matrix 7c — Ignorados shows the "ex-miembro" mark and Deshacer still works', async () => {
    const withFormerMember = {
      open: { count: 0, items: [], hasMore: false, total: 0 },
      pendingRotation: { count: 0, items: [], hasMore: false, total: 0 },
      dismissed: {
        count: 1,
        items: [
          {
            dismissalId: 7,
            kind: 'aws-access-key',
            reason: 'dummy',
            note: null,
            by: 'Ana',
            byFormerMember: true,
            at: new Date().toISOString(),
            paths: ['dummies.md'],
            morePaths: 0,
          },
        ],
        hasMore: false,
        total: 1,
      },
    };
    const afterRevoke = {
      open: { count: 0, items: [], hasMore: false, total: 0 },
      pendingRotation: { count: 0, items: [], hasMore: false, total: 0 },
      dismissed: { count: 0, items: [], hasMore: false, total: 0 },
    };
    let getSecretsCallCount = 0;
    let revokeCalled = false;
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (/\/dismissals\/7\/revoke$/.test(url)) {
        revokeCalled = true;
        return Promise.resolve({ ok: true, json: async () => ({ ok: true }) });
      }
      let response: unknown = TREE;
      if (url.includes('/me')) response = ME;
      else if (url.includes('/summary')) response = SUMMARY;
      else if (url.includes('/activity')) response = ACTIVITY;
      else if (url.includes('/topics')) response = TOPICS;
      else if (url.includes('/secrets')) {
        response = getSecretsCallCount === 0 ? withFormerMember : afterRevoke;
        getSecretsCallCount++;
      } else if (url.includes('/tree')) response = TREE;
      return Promise.resolve({ ok: true, json: async () => response });
    });

    renderDashboard();
    await waitFor(() => expect(screen.getByText(/ignorados \(1\)/i)).toBeInTheDocument());
    await userEvent.click(screen.getByText(/ignorados \(1\)/i));
    expect(screen.getByText(/ana.*ex-miembro/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /deshacer/i }));
    await waitFor(() => expect(revokeCalled).toBe(true));
    await waitFor(() => expect(screen.queryByText(/ignorados/i)).not.toBeInTheDocument());
  });

  it('ack on a PENDING-ROTATION finding removes it from view', async () => {
    const secretsBeforeAck = {
      open: { count: 0, items: [], hasMore: false, total: 0 },
      pendingRotation: {
        count: 1,
        items: [
          { id: 7, path: 'rotated.md', kind: 'aws-access-key', since: new Date().toISOString() },
        ],
        hasMore: false,
        total: 1,
      },
      dismissed: { count: 0, items: [], hasMore: false, total: 0 },
    };
    // After the ack, the server's pendingRotation query (isNull(acknowledgedAt)) no
    // longer matches this row — the refetch reflects that.
    const secretsAfterAck = {
      open: { count: 0, items: [], hasMore: false, total: 0 },
      pendingRotation: { count: 0, items: [], hasMore: false, total: 0 },
      dismissed: { count: 0, items: [], hasMore: false, total: 0 },
    };

    let ackCalled = false;
    let getSecretsCallCount = 0;
    global.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url.includes('/secrets/7/ack')) {
        ackCalled = true;
        expect(init?.method).toBe('POST');
        return Promise.resolve({ ok: true, json: async () => ({ ok: true }) });
      }
      let response: unknown = TREE;
      if (url.includes('/me')) response = ME;
      else if (url.includes('/summary')) response = SUMMARY;
      else if (url.includes('/activity')) response = ACTIVITY;
      else if (url.includes('/topics')) response = TOPICS;
      else if (url.includes('/secrets')) {
        getSecretsCallCount++;
        response = getSecretsCallCount <= 1 ? secretsBeforeAck : secretsAfterAck;
      } else if (url.includes('/tree')) response = TREE;
      return Promise.resolve({ ok: true, json: async () => response });
    });

    renderDashboard();
    await waitFor(() =>
      expect(screen.getByText(/pendiente rotar credencial/i)).toBeInTheDocument(),
    );
    await userEvent.click(screen.getByText(/rotated\.md/));

    await userEvent.click(screen.getByRole('button', { name: /^ya roté la credencial$/i }));

    await waitFor(() => expect(ackCalled).toBe(true));
    await waitFor(() => expect(screen.queryByText(/rotated\.md/)).not.toBeInTheDocument());
  });

  it('shows 404 state when fetch returns 404', async () => {
    global.fetch = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('not_found'), { status: 404 }));

    renderDashboard();
    await waitFor(() => expect(screen.getByText(/parche no encontrado/i)).toBeInTheDocument());
  });

  it('redirects to /entrar on 401', async () => {
    global.fetch = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('unauthorized'), { status: 401 }));

    const { container } = renderDashboard();
    // After redirect, nothing should be in container (MemoryRouter navigates but no /entrar route)
    await waitFor(() => {
      expect(container.querySelector('h1')).not.toBeInTheDocument();
    });
  });

  // ---------------------------------------------------------------------------
  // Conflict pill / banner link behavior (PARCHE-007-A fix)
  // ---------------------------------------------------------------------------

  it('1 conflict → hero pill links to /g/:slug/c/<encoded copyPath>', async () => {
    const copyPath = 'notes/my note (conflicto vale).md';
    const summaryWithConflict = { ...SUMMARY, conflicts: 1 };
    const conflictRows = [
      {
        copyPath,
        originalPath: 'notes/my note.md',
        base: 'abc123',
        autorCopia: 'vale',
        at: new Date().toISOString(),
      },
    ];

    global.fetch = vi.fn().mockImplementation((url: string) => {
      let response: unknown = TREE;
      if (url.includes('/me')) response = ME;
      else if (url.includes('/summary')) response = summaryWithConflict;
      else if (url.includes('/activity')) response = ACTIVITY;
      else if (url.includes('/topics')) response = TOPICS;
      else if (url.includes('/secrets')) response = EMPTY_SECRETS;
      else if (url.includes('/tree')) response = TREE;
      else if (url.includes('/conflicts')) response = conflictRows;
      return Promise.resolve({ ok: true, json: async () => response });
    });

    renderDashboard();
    await waitFor(() => screen.getByRole('heading', { level: 1 }));

    // Wait for conflict rows to load (fetched after summary)
    await waitFor(() =>
      expect(
        screen
          .getAllByRole('link')
          .some((l) => l.getAttribute('href')?.includes(encodeURIComponent(copyPath))),
      ).toBe(true),
    );

    const expectedHref = `/g/cya/c/${encodeURIComponent(copyPath)}`;
    const links = screen.getAllByRole('link');
    const conflictLink = links.find((l) => l.getAttribute('href') === expectedHref);
    expect(conflictLink).toBeTruthy();
  });

  it('multiple conflicts → banner shows a link per conflict (not a single direct link)', async () => {
    const copyPaths = ['notes/file-a (conflicto vale).md', 'notes/file-b (conflicto joys).md'];
    const summaryWithConflicts = { ...SUMMARY, conflicts: 2 };
    const conflictRows = copyPaths.map((cp, i) => ({
      copyPath: cp,
      originalPath: `notes/file-${String.fromCharCode(97 + i)}.md`,
      base: `base${i}`,
      autorCopia: i === 0 ? 'vale' : 'joys',
      at: new Date().toISOString(),
    }));

    global.fetch = vi.fn().mockImplementation((url: string) => {
      let response: unknown = TREE;
      if (url.includes('/me')) response = ME;
      else if (url.includes('/summary')) response = summaryWithConflicts;
      else if (url.includes('/activity')) response = ACTIVITY;
      else if (url.includes('/topics')) response = TOPICS;
      else if (url.includes('/secrets')) response = EMPTY_SECRETS;
      else if (url.includes('/tree')) response = TREE;
      else if (url.includes('/conflicts')) response = conflictRows;
      return Promise.resolve({ ok: true, json: async () => response });
    });

    renderDashboard();
    await waitFor(() => screen.getByRole('heading', { level: 1 }));

    // Wait for the conflict list to appear (triggered by summary.conflicts > 1 + conflictRows loaded)
    await waitFor(() => expect(screen.getByText(/ver todos/i)).toBeInTheDocument());

    // Each copyPath must appear as a link with the correct encoded href
    for (const cp of copyPaths) {
      const expectedHref = `/g/cya/c/${encodeURIComponent(cp)}`;
      const link = screen.getAllByRole('link').find((l) => l.getAttribute('href') === expectedHref);
      expect(link).toBeTruthy();
    }
  });

  it('0 conflicts → no conflict pill or banner', async () => {
    mockFetch(); // SUMMARY has conflicts: 0
    renderDashboard();
    await waitFor(() => screen.getByRole('heading', { level: 1 }));
    // No element containing "conflicto" or "conflictos" should be present
    expect(screen.queryByText(/conflicto/i)).not.toBeInTheDocument();
  });
});
