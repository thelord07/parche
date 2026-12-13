/**
 * PARCHE-012 — GET /api/web/g/:slug/secrets + POST .../secrets/:id/ack.
 * A5/R4: solo owner/admin ven el aviso; editor/reader → 403.
 * A4: el payload nunca trae fingerprint, line ni el valor del secreto.
 */
import { PassThrough } from 'node:stream';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { files, groups, members, secretDismissals, secretFindings } from '../../db/schema.js';
import { buildServer } from '../../server.js';
import {
  cleanupDir,
  createTestTransport,
  makeApp,
  makeConfig,
  makeTempDataDir,
  seedGroupWithDevice,
  seedMember,
  seedWebSession,
  seedWebUser,
} from '../../test-helpers.js';

async function setup() {
  const dataDir = await makeTempDataDir();
  const app = await makeApp(dataDir);
  await app.ready();

  const group = await seedGroupWithDevice(app, { slug: 'secrets-grp' });
  const ownerSession = seedWebSession(app, group.userId);

  const admin = seedWebUser(app, { email: 'admin@secrets.test' });
  seedMember(app, { groupSlug: 'secrets-grp', userId: admin.userId, role: 'admin' });
  const adminSession = seedWebSession(app, admin.userId);

  const editor = seedWebUser(app, { email: 'editor@secrets.test' });
  seedMember(app, { groupSlug: 'secrets-grp', userId: editor.userId, role: 'editor' });
  const editorSession = seedWebSession(app, editor.userId);

  const reader = seedWebUser(app, { email: 'reader@secrets.test' });
  seedMember(app, { groupSlug: 'secrets-grp', userId: reader.userId, role: 'reader' });
  const readerSession = seedWebSession(app, reader.userId);

  // Seed one live .md with an open finding
  const now = new Date().toISOString();
  app.db
    .insert(files)
    .values({
      groupId: group.groupId,
      path: 'leak.md',
      pathKey: 'leak.md',
      headHash: 'a'.repeat(64),
      headSeq: 1,
    })
    .run();
  const [openRow] = app.db
    .insert(secretFindings)
    .values({
      groupId: group.groupId,
      path: 'leak.md',
      hash: 'a'.repeat(64),
      kind: 'aws-access-key',
      fingerprint: 'abc123def456',
      foundAt: now,
      resolvedAt: null,
      acknowledgedAt: null,
      acknowledgedBy: null,
    })
    .returning()
    .all();

  // Seed a resolved-but-not-acked row (pendingRotation)
  app.db
    .insert(files)
    .values({
      groupId: group.groupId,
      path: 'rotated.md',
      pathKey: 'rotated.md',
      headHash: 'b'.repeat(64),
      headSeq: 2,
    })
    .run();
  const [pendingRow] = app.db
    .insert(secretFindings)
    .values({
      groupId: group.groupId,
      path: 'rotated.md',
      hash: 'c'.repeat(64),
      kind: 'parche-token',
      fingerprint: 'def456abc123',
      foundAt: now,
      resolvedAt: now,
      acknowledgedAt: null,
      acknowledgedBy: null,
    })
    .returning()
    .all();

  return {
    dataDir,
    app,
    group,
    ownerSession,
    adminSession,
    editorSession,
    readerSession,
    openRow: openRow!,
    pendingRow: pendingRow!,
    cleanup: async () => {
      await app.close();
      await cleanupDir(dataDir);
    },
  };
}

describe('GET /api/web/g/:slug/secrets', () => {
  let ctx: Awaited<ReturnType<typeof setup>>;

  beforeEach(async () => {
    ctx = await setup();
  });

  afterEach(async () => {
    await ctx.cleanup();
  });

  it('owner → 200 with open + pendingRotation lists', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/web/g/secrets-grp/secrets',
      cookies: { parche_session: ctx.ownerSession },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{
      open: { count: number; items: unknown[]; total: number };
      pendingRotation: { count: number; items: unknown[]; total: number };
    }>();
    expect(body.open.count).toBe(1);
    expect(body.open.items).toHaveLength(1);
    expect(body.open.total).toBe(1);
    expect(body.pendingRotation.count).toBe(1);
    expect(body.pendingRotation.items).toHaveLength(1);
    expect(body.pendingRotation.total).toBe(1);
  });

  it('admin → 200', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/web/g/secrets-grp/secrets',
      cookies: { parche_session: ctx.adminSession },
    });
    expect(res.statusCode).toBe(200);
  });

  it('editor → 403', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/web/g/secrets-grp/secrets',
      cookies: { parche_session: ctx.editorSession },
    });
    expect(res.statusCode).toBe(403);
  });

  it('reader → 403', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/web/g/secrets-grp/secrets',
      cookies: { parche_session: ctx.readerSession },
    });
    expect(res.statusCode).toBe(403);
  });

  it('without session → 401', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/web/g/secrets-grp/secrets' });
    expect(res.statusCode).toBe(401);
  });

  it('non-member / nonexistent group → 404', async () => {
    const res1 = await ctx.app.inject({
      method: 'GET',
      url: '/api/web/g/no-such-group/secrets',
      cookies: { parche_session: ctx.ownerSession },
    });
    expect(res1.statusCode).toBe(404);
  });

  it('never includes fingerprint, line, or the secret value', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/web/g/secrets-grp/secrets',
      cookies: { parche_session: ctx.ownerSession },
    });
    const text = res.body;
    expect(text).not.toContain('abc123def456');
    expect(text).not.toContain('def456abc123');
    expect(text).not.toContain('fingerprint');
    expect(text).not.toMatch(/"line"/);
    expect(text).not.toMatch(/"value"/);
  });

  it('a resolved+acked finding does not appear in pendingRotation', async () => {
    const now = new Date().toISOString();
    ctx.app.db
      .update(secretFindings)
      .set({ acknowledgedAt: now, acknowledgedBy: ctx.group.userId })
      .where(eq(secretFindings.id, ctx.pendingRow.id))
      .run();

    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/web/g/secrets-grp/secrets',
      cookies: { parche_session: ctx.ownerSession },
    });
    const body = res.json<{ pendingRotation: { items: Array<{ path: string }> } }>();
    expect(body.pendingRotation.items.some((i) => i.path === 'rotated.md')).toBe(false);
  });

  it('the note view and raw are not hidden for a path with an open finding (nothing is destroyed)', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/web/g/secrets-grp/note?path=leak.md',
      cookies: { parche_session: ctx.readerSession },
    });
    // 200 or 404 (blob not actually stored here) — either way, never gated by the secret finding.
    expect([200, 404]).toContain(res.statusCode);
    expect(res.statusCode).not.toBe(403);
  });
});

describe('POST /api/web/g/:slug/secrets/:id/ack', () => {
  let ctx: Awaited<ReturnType<typeof setup>>;

  beforeEach(async () => {
    ctx = await setup();
  });

  afterEach(async () => {
    await ctx.cleanup();
  });

  function postAck(app: FastifyInstance, id: number, cookie?: string, csrf = true) {
    return app.inject({
      method: 'POST',
      url: `/api/web/g/secrets-grp/secrets/${id}/ack`,
      headers: {
        'content-type': 'application/json',
        ...(csrf ? { 'x-parche-csrf': '1' } : {}),
      },
      ...(cookie ? { cookies: { parche_session: cookie } } : {}),
      payload: {},
    });
  }

  it('without session → 401', async () => {
    const res = await postAck(ctx.app, ctx.openRow.id);
    expect(res.statusCode).toBe(401);
  });

  it('nonexistent group → 404', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/web/g/no-such-group/secrets/${ctx.openRow.id}/ack`,
      headers: { 'content-type': 'application/json', 'x-parche-csrf': '1' },
      cookies: { parche_session: ctx.ownerSession },
      payload: {},
    });
    expect(res.statusCode).toBe(404);
  });

  it('id belonging to another group → 404', async () => {
    const other = await seedGroupWithDevice(ctx.app, { slug: 'other-secrets-grp' });
    const otherOwnerSession = seedWebSession(ctx.app, other.userId);
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/web/g/other-secrets-grp/secrets/' + ctx.openRow.id + '/ack',
      headers: { 'content-type': 'application/json', 'x-parche-csrf': '1' },
      cookies: { parche_session: otherOwnerSession },
      payload: {},
    });
    expect(res.statusCode).toBe(404);
  });

  it('editor → 403', async () => {
    const res = await postAck(ctx.app, ctx.openRow.id, ctx.editorSession);
    expect(res.statusCode).toBe(403);
  });

  it('reader → 403', async () => {
    const res = await postAck(ctx.app, ctx.openRow.id, ctx.readerSession);
    expect(res.statusCode).toBe(403);
  });

  it('owner without CSRF header → 403', async () => {
    const res = await postAck(ctx.app, ctx.openRow.id, ctx.ownerSession, false);
    expect(res.statusCode).toBe(403);
  });

  it('owner → 200, ack is persisted', async () => {
    const res = await postAck(ctx.app, ctx.pendingRow.id, ctx.ownerSession);
    expect(res.statusCode).toBe(200);

    const row = ctx.app.db
      .select()
      .from(secretFindings)
      .where(
        and(
          eq(secretFindings.id, ctx.pendingRow.id),
          eq(secretFindings.groupId, ctx.group.groupId),
        ),
      )
      .get();
    expect(row?.acknowledgedAt).not.toBeNull();
    expect(row?.acknowledgedBy).toBe(ctx.group.userId);
  });

  it('admin → 200', async () => {
    const res = await postAck(ctx.app, ctx.pendingRow.id, ctx.adminSession);
    expect(res.statusCode).toBe(200);
  });

  it('is idempotent: a second ack does not change acknowledged_at', async () => {
    await postAck(ctx.app, ctx.pendingRow.id, ctx.ownerSession);
    const first = ctx.app.db
      .select({ at: secretFindings.acknowledgedAt })
      .from(secretFindings)
      .where(eq(secretFindings.id, ctx.pendingRow.id))
      .get();

    await new Promise((r) => setTimeout(r, 5));
    await postAck(ctx.app, ctx.pendingRow.id, ctx.ownerSession);
    const second = ctx.app.db
      .select({ at: secretFindings.acknowledgedAt })
      .from(secretFindings)
      .where(eq(secretFindings.id, ctx.pendingRow.id))
      .get();

    expect(second?.at).toBe(first?.at);
  });

  it('invalid :id → 400', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/web/g/secrets-grp/secrets/not-a-number/ack',
      headers: { 'content-type': 'application/json', 'x-parche-csrf': '1' },
      cookies: { parche_session: ctx.ownerSession },
      payload: {},
    });
    expect(res.statusCode).toBe(400);
  });

  it('nonexistent id (within the group) → 404', async () => {
    const res = await postAck(ctx.app, 999999, ctx.ownerSession);
    expect(res.statusCode).toBe(404);
  });

  it('removed member → 404 (requireWebGroup gates on removed_at IS NULL)', async () => {
    const grp = ctx.app.db
      .select({ id: groups.id })
      .from(groups)
      .where(eq(groups.slug, 'secrets-grp'))
      .get();
    expect(grp).toBeDefined();

    // Owner-admin removes themselves from the group's membership table directly
    // (tombstone, never a DELETE — matches CLAUDE.md "revocación es siempre UPDATE").
    const now = new Date().toISOString();
    ctx.app.db
      .update(members)
      .set({ removedAt: now })
      .where(and(eq(members.groupId, grp!.id), eq(members.userId, ctx.group.userId)))
      .run();

    const res = await postAck(ctx.app, ctx.openRow.id, ctx.ownerSession);
    expect(res.statusCode).toBe(404);
  });

  // PARCHE-014 (S5/B4) — un hallazgo con resolved_at IS NULL (todavía en el
  // head vivo) nunca puede "ya rotarse": 409 `still_present`, y no escribe
  // acknowledged_at/acknowledged_by. Reemplaza el test anterior, que
  // asumía (comportamiento ya corregido) que el ack sobre un abierto era un
  // 200 silencioso.
  it('ack on an open finding → 409 still_present, does not write acknowledged_at', async () => {
    const res = await postAck(ctx.app, ctx.openRow.id, ctx.ownerSession);
    expect(res.statusCode).toBe(409);
    expect(res.json<{ error: string }>().error).toBe('still_present');

    const row = ctx.app.db
      .select({ acknowledgedAt: secretFindings.acknowledgedAt })
      .from(secretFindings)
      .where(eq(secretFindings.id, ctx.openRow.id))
      .get();
    expect(row?.acknowledgedAt).toBeNull();

    // Sigue abierto (resolved_at sigue null).
    const getRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/web/g/secrets-grp/secrets',
      cookies: { parche_session: ctx.ownerSession },
    });
    const body = getRes.json<{ open: { items: Array<{ path: string }> } }>();
    expect(body.open.items.some((i) => i.path === 'leak.md')).toBe(true);
  });

  // Nota (no cubierta aquí): el caso borde "resolved_at IS NULL con la ruta
  // en tombstone" es imposible de aislar en un test determinista contra
  // app.inject() con el server real corriendo, porque el backfill en
  // background (scan-path.ts/backfill.ts, PARCHE-012 D2/N4) reconcilia esa
  // misma condición de forma asíncrona (resolveAllForPath cierra
  // resolved_at al detectar headHash null) — la ventana de carrera depende
  // del timing del backfill. La regla del 409 (`resolvedAt === null`, sin
  // consultar `files`) ya queda cubierta por el test de arriba; el tester
  // puede ejercitarla de forma determinista si lo necesita con un db falso.
});

// ---------------------------------------------------------------------------
// PARCHE-013 (A11) — un hallazgo cerrado por `rules_update` nunca aparece en
// `pendingRotation`: ni en `items`, ni en `count`, ni en `total` (las tres
// queries del endpoint deben ser coherentes entre sí).
// ---------------------------------------------------------------------------
describe('GET /api/web/g/:slug/secrets — rules_update excluido de pendingRotation (A11)', () => {
  let ctx: Awaited<ReturnType<typeof setup>>;

  beforeEach(async () => {
    ctx = await setup();
  });

  afterEach(async () => {
    await ctx.cleanup();
  });

  it('una fila con resolved_reason=rules_update no aparece en items/count/total de pendingRotation', async () => {
    const before = await ctx.app.inject({
      method: 'GET',
      url: '/api/web/g/secrets-grp/secrets',
      cookies: { parche_session: ctx.ownerSession },
    });
    const beforeBody = before.json<{
      pendingRotation: { count: number; total: number; items: Array<{ path: string }> };
    }>();
    // El fixture base (ctx.pendingRow) ya tiene exactamente 1 fila pendiente
    // de rotar (`rotated.md`).
    expect(beforeBody.pendingRotation.items.map((i) => i.path)).toEqual(['rotated.md']);

    const now = new Date().toISOString();
    ctx.app.db
      .insert(files)
      .values({
        groupId: ctx.group.groupId,
        path: 'rules-update.md',
        pathKey: 'rules-update.md',
        headHash: 'e'.repeat(64),
        headSeq: 3,
      })
      .run();
    ctx.app.db
      .insert(secretFindings)
      .values({
        groupId: ctx.group.groupId,
        path: 'rules-update.md',
        hash: 'e'.repeat(64),
        kind: 'stripe-secret-key',
        fingerprint: 'fedcba987654',
        foundAt: now,
        resolvedAt: now,
        resolvedReason: 'rules_update',
        acknowledgedAt: null,
        acknowledgedBy: null,
      })
      .run();

    const after = await ctx.app.inject({
      method: 'GET',
      url: '/api/web/g/secrets-grp/secrets',
      cookies: { parche_session: ctx.ownerSession },
    });
    const afterBody = after.json<{
      pendingRotation: { count: number; total: number; items: Array<{ path: string }> };
    }>();

    // ITEMS: la fila rules_update no aparece.
    expect(afterBody.pendingRotation.items.some((i) => i.path === 'rules-update.md')).toBe(false);
    // COUNT (DISTINCT path) y TOTAL (COUNT(*)) no se mueven — las tres
    // queries de pendingRotation están alineadas (A11).
    expect(afterBody.pendingRotation.count).toBe(beforeBody.pendingRotation.count);
    expect(afterBody.pendingRotation.total).toBe(beforeBody.pendingRotation.total);

    // Tampoco aparece en `open` (ya está resuelto).
    const openBody = after.json<{ open: { items: Array<{ path: string }> } }>();
    expect(openBody.open.items.some((i) => i.path === 'rules-update.md')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// PARCHE-014 — POST .../secrets/:id/dismiss, POST .../dismissals/:id/revoke,
// y el bloque `dismissed` del GET. Tests básicos de humo (la matriz completa
// la cubre el tester en src/routes/web/secrets.test.ts, S10).
// ---------------------------------------------------------------------------
describe('POST /api/web/g/:slug/secrets/:id/dismiss + revoke + bloque dismissed', () => {
  let ctx: Awaited<ReturnType<typeof setup>>;

  beforeEach(async () => {
    ctx = await setup();
  });

  afterEach(async () => {
    await ctx.cleanup();
  });

  function postDismiss(
    app: FastifyInstance,
    id: number,
    body: { reason: string; note?: string },
    cookie?: string,
    csrf = true,
  ) {
    return app.inject({
      method: 'POST',
      url: `/api/web/g/secrets-grp/secrets/${id}/dismiss`,
      headers: {
        'content-type': 'application/json',
        ...(csrf ? { 'x-parche-csrf': '1' } : {}),
      },
      ...(cookie ? { cookies: { parche_session: cookie } } : {}),
      payload: body,
    });
  }

  function postRevoke(app: FastifyInstance, dismissalId: number, cookie?: string) {
    return app.inject({
      method: 'POST',
      url: `/api/web/g/secrets-grp/secrets/dismissals/${dismissalId}/revoke`,
      headers: { 'content-type': 'application/json', 'x-parche-csrf': '1' },
      ...(cookie ? { cookies: { parche_session: cookie } } : {}),
      payload: {},
    });
  }

  it('owner → 200, hallazgo sale de open y aparece en dismissed', async () => {
    const res = await postDismiss(ctx.app, ctx.openRow.id, { reason: 'dummy' }, ctx.ownerSession);
    expect(res.statusCode).toBe(200);
    const body = res.json<{ dismissalId: number; reason: string; alreadyDismissed: boolean }>();
    expect(body.alreadyDismissed).toBe(false);
    expect(body.reason).toBe('dummy');

    const get = await ctx.app.inject({
      method: 'GET',
      url: '/api/web/g/secrets-grp/secrets',
      cookies: { parche_session: ctx.ownerSession },
    });
    const getBody = get.json<{
      open: { items: Array<{ path: string }> };
      dismissed: {
        count: number;
        items: Array<{ dismissalId: number; kind: string; by: string; byFormerMember: boolean }>;
      };
    }>();
    expect(getBody.open.items.some((i) => i.path === 'leak.md')).toBe(false);
    expect(getBody.dismissed.count).toBe(1);
    expect(getBody.dismissed.items[0]?.dismissalId).toBe(body.dismissalId);
    expect(getBody.dismissed.items[0]?.byFormerMember).toBe(false);
  });

  it('segundo dismiss es idempotente: mismo dismissalId, alreadyDismissed=true, reason original intacta', async () => {
    const first = await postDismiss(ctx.app, ctx.openRow.id, { reason: 'dummy' }, ctx.ownerSession);
    const firstBody = first.json<{ dismissalId: number; reason: string }>();

    const second = await postDismiss(
      ctx.app,
      ctx.openRow.id,
      { reason: 'other' },
      ctx.ownerSession,
    );
    expect(second.statusCode).toBe(200);
    const secondBody = second.json<{
      dismissalId: number;
      reason: string;
      alreadyDismissed: boolean;
    }>();
    expect(secondBody.alreadyDismissed).toBe(true);
    expect(secondBody.dismissalId).toBe(firstBody.dismissalId);
    expect(secondBody.reason).toBe('dummy');
  });

  it('también funciona sobre un hallazgo de pendingRotation (Q6) y no escribe acuse', async () => {
    const res = await postDismiss(
      ctx.app,
      ctx.pendingRow.id,
      { reason: 'false_positive' },
      ctx.ownerSession,
    );
    expect(res.statusCode).toBe(200);

    const row = ctx.app.db
      .select({ acknowledgedAt: secretFindings.acknowledgedAt })
      .from(secretFindings)
      .where(eq(secretFindings.id, ctx.pendingRow.id))
      .get();
    expect(row?.acknowledgedAt).toBeNull();

    const get = await ctx.app.inject({
      method: 'GET',
      url: '/api/web/g/secrets-grp/secrets',
      cookies: { parche_session: ctx.ownerSession },
    });
    const getBody = get.json<{ pendingRotation: { items: Array<{ path: string }> } }>();
    expect(getBody.pendingRotation.items.some((i) => i.path === 'rotated.md')).toBe(false);
  });

  it('nota con forma de secreto → 422 secret_in_note, no crea descarte', async () => {
    const res = await postDismiss(
      ctx.app,
      ctx.openRow.id,
      { reason: 'other', note: 'AKIAIOSFODNN7EXAMPLE' },
      ctx.ownerSession,
    );
    expect(res.statusCode).toBe(422);
    expect(res.json<{ error: string }>().error).toBe('secret_in_note');
    expect(res.body).not.toContain('AKIAIOSFODNN7EXAMPLE');

    const get = await ctx.app.inject({
      method: 'GET',
      url: '/api/web/g/secrets-grp/secrets',
      cookies: { parche_session: ctx.ownerSession },
    });
    const getBody = get.json<{ dismissed: { count: number } }>();
    expect(getBody.dismissed.count).toBe(0);
  });

  it('editor → 403 en dismiss y en revoke', async () => {
    const dismissRes = await postDismiss(
      ctx.app,
      ctx.openRow.id,
      { reason: 'dummy' },
      ctx.editorSession,
    );
    expect(dismissRes.statusCode).toBe(403);

    const revokeRes = await postRevoke(ctx.app, 1, ctx.editorSession);
    expect(revokeRes.statusCode).toBe(403);
  });

  it('reader → 403 en dismiss y en revoke', async () => {
    const dismissRes = await postDismiss(
      ctx.app,
      ctx.openRow.id,
      { reason: 'dummy' },
      ctx.readerSession,
    );
    expect(dismissRes.statusCode).toBe(403);

    const revokeRes = await postRevoke(ctx.app, 1, ctx.readerSession);
    expect(revokeRes.statusCode).toBe(403);
  });

  it('sin CSRF → 403', async () => {
    const res = await postDismiss(
      ctx.app,
      ctx.openRow.id,
      { reason: 'dummy' },
      ctx.ownerSession,
      false,
    );
    expect(res.statusCode).toBe(403);
  });

  it('invalid body → 400', async () => {
    const res = await postDismiss(
      ctx.app,
      ctx.openRow.id,
      { reason: 'not-a-valid-reason' },
      ctx.ownerSession,
    );
    expect(res.statusCode).toBe(400);
  });

  it('hallazgo inexistente → 404', async () => {
    const res = await postDismiss(ctx.app, 999999, { reason: 'dummy' }, ctx.ownerSession);
    expect(res.statusCode).toBe(404);
  });

  it('revoke: admin distinto del creador puede revocar (Q2) y reabre el hallazgo', async () => {
    const dismiss = await postDismiss(
      ctx.app,
      ctx.openRow.id,
      { reason: 'dummy' },
      ctx.ownerSession,
    );
    const { dismissalId } = dismiss.json<{ dismissalId: number }>();

    const revoke = await postRevoke(ctx.app, dismissalId, ctx.adminSession);
    expect(revoke.statusCode).toBe(200);

    const get = await ctx.app.inject({
      method: 'GET',
      url: '/api/web/g/secrets-grp/secrets',
      cookies: { parche_session: ctx.ownerSession },
    });
    const getBody = get.json<{
      open: { items: Array<{ path: string }> };
      dismissed: { count: number };
    }>();
    expect(getBody.open.items.some((i) => i.path === 'leak.md')).toBe(true);
    expect(getBody.dismissed.count).toBe(0);
  });

  it('revoke es idempotente y un dismissalId de otro grupo → 404', async () => {
    const dismiss = await postDismiss(
      ctx.app,
      ctx.openRow.id,
      { reason: 'dummy' },
      ctx.ownerSession,
    );
    const { dismissalId } = dismiss.json<{ dismissalId: number }>();

    const first = await postRevoke(ctx.app, dismissalId, ctx.ownerSession);
    expect(first.statusCode).toBe(200);
    const second = await postRevoke(ctx.app, dismissalId, ctx.ownerSession);
    expect(second.statusCode).toBe(200);

    const other = await seedGroupWithDevice(ctx.app, { slug: 'other-dismiss-grp' });
    const otherOwnerSession = seedWebSession(ctx.app, other.userId);
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/web/g/other-dismiss-grp/secrets/dismissals/${dismissalId}/revoke`,
      headers: { 'content-type': 'application/json', 'x-parche-csrf': '1' },
      cookies: { parche_session: otherOwnerSession },
      payload: {},
    });
    expect(res.statusCode).toBe(404);
  });

  it('memoria por fingerprint: el mismo fingerprint en otra nota no reaparece como abierto', async () => {
    await postDismiss(ctx.app, ctx.openRow.id, { reason: 'dummy' }, ctx.ownerSession);

    const now = new Date().toISOString();
    ctx.app.db
      .insert(files)
      .values({
        groupId: ctx.group.groupId,
        path: 'other-note.md',
        pathKey: 'other-note.md',
        headHash: 'f'.repeat(64),
        headSeq: 10,
      })
      .run();
    ctx.app.db
      .insert(secretFindings)
      .values({
        groupId: ctx.group.groupId,
        path: 'other-note.md',
        hash: 'f'.repeat(64),
        kind: 'aws-access-key',
        fingerprint: 'abc123def456', // mismo fingerprint que ctx.openRow
        foundAt: now,
        resolvedAt: null,
        acknowledgedAt: null,
        acknowledgedBy: null,
      })
      .run();

    const get = await ctx.app.inject({
      method: 'GET',
      url: '/api/web/g/secrets-grp/secrets',
      cookies: { parche_session: ctx.ownerSession },
    });
    const getBody = get.json<{
      open: { items: Array<{ path: string }> };
      dismissed: { items: Array<{ paths: string[] }> };
    }>();
    expect(getBody.open.items.some((i) => i.path === 'other-note.md')).toBe(false);
    expect(getBody.dismissed.items[0]?.paths).toContain('other-note.md');
  });

  it('nunca incluye fingerprint en dismiss/revoke/dismissed', async () => {
    const dismiss = await postDismiss(
      ctx.app,
      ctx.openRow.id,
      { reason: 'dummy' },
      ctx.ownerSession,
    );
    expect(dismiss.body).not.toContain('abc123def456');

    const get = await ctx.app.inject({
      method: 'GET',
      url: '/api/web/g/secrets-grp/secrets',
      cookies: { parche_session: ctx.ownerSession },
    });
    expect(get.body).not.toContain('abc123def456');
    expect(get.body).not.toMatch(/"fingerprint"/);
    expect(get.body).not.toMatch(/"line"/);
    expect(get.body).not.toMatch(/"value"/);
  });

  it('cap de 20 paths: un fingerprint descartado presente en 100 rutas vivas → paths.length === 20 y morePaths === 80', async () => {
    const dismiss = await postDismiss(
      ctx.app,
      ctx.openRow.id,
      { reason: 'dummy' },
      ctx.ownerSession,
    );
    expect(dismiss.statusCode).toBe(200);

    const now = new Date().toISOString();
    // ctx.openRow ya cubre leak.md (1 ruta) — se añaden 99 rutas vivas más
    // con el MISMO fingerprint para llegar a 100 en total.
    for (let i = 0; i < 99; i++) {
      const path = `many-paths-${i}.md`;
      ctx.app.db
        .insert(files)
        .values({
          groupId: ctx.group.groupId,
          path,
          pathKey: path,
          headHash: 'd'.repeat(64),
          headSeq: 100 + i,
        })
        .run();
      ctx.app.db
        .insert(secretFindings)
        .values({
          groupId: ctx.group.groupId,
          path,
          hash: 'd'.repeat(64),
          kind: 'aws-access-key',
          fingerprint: 'abc123def456', // mismo fingerprint que ctx.openRow
          foundAt: now,
          resolvedAt: null,
          acknowledgedAt: null,
          acknowledgedBy: null,
        })
        .run();
    }

    const get = await ctx.app.inject({
      method: 'GET',
      url: '/api/web/g/secrets-grp/secrets',
      cookies: { parche_session: ctx.ownerSession },
    });
    const getBody = get.json<{
      dismissed: { items: Array<{ paths: string[]; morePaths: number }> };
    }>();
    expect(getBody.dismissed.items[0]?.paths.length).toBe(20);
    expect(getBody.dismissed.items[0]?.morePaths).toBe(80);
  });
});

// ---------------------------------------------------------------------------
// PARCHE-014 (matriz 2, A4) — el 422 `secret_in_note` no debe repetir la nota
// ni el fingerprint en NINGÚN log pino, no solo en el cuerpo HTTP.
// `no-console-secrets.test.ts` solo hace regex de `console.*`; pino sale por
// otro lado — arnés copiado de `auth.secrets.test.ts`.
// ---------------------------------------------------------------------------
describe('POST .../secrets/:id/dismiss — A4: la note rechazada nunca sale por pino (ronda 1)', () => {
  let dataDir: string;
  let app: FastifyInstance;
  let logOutput: string;
  let stdoutWrites: string;
  let stdoutWrite: typeof process.stdout.write;

  beforeEach(async () => {
    dataDir = await makeTempDataDir();

    logOutput = '';
    const logStream = new PassThrough();
    logStream.on('data', (chunk: Buffer) => {
      logOutput += chunk.toString();
    });

    stdoutWrites = '';
    stdoutWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = (chunk: string | Uint8Array) => {
      stdoutWrites += typeof chunk === 'string' ? chunk : chunk.toString();
      return stdoutWrite(chunk as string);
    };

    app = await buildServer(
      { ...makeConfig(dataDir), logLevel: 'info' },
      { logStream, transport: createTestTransport().transporter },
    );
    await app.ready();
  });

  afterEach(async () => {
    process.stdout.write = stdoutWrite;
    await app.close();
    await cleanupDir(dataDir);
  });

  it('el 422 y el pino capturado no contienen la note rechazada ni el fingerprint del hallazgo', async () => {
    const group = await seedGroupWithDevice(app, { slug: 'a4-dismiss-grp' });
    const ownerSession = seedWebSession(app, group.userId);

    const now = new Date().toISOString();
    app.db
      .insert(files)
      .values({
        groupId: group.groupId,
        path: 'a4-leak.md',
        pathKey: 'a4-leak.md',
        headHash: 'a'.repeat(64),
        headSeq: 1,
      })
      .run();
    const [openRow] = app.db
      .insert(secretFindings)
      .values({
        groupId: group.groupId,
        path: 'a4-leak.md',
        hash: 'a'.repeat(64),
        kind: 'aws-access-key',
        fingerprint: 'fp4secretno1',
        foundAt: now,
        resolvedAt: null,
        acknowledgedAt: null,
        acknowledgedBy: null,
      })
      .returning()
      .all();

    // Construida por concatenación (lección PARCHE-013 / GitHub push protection).
    const secretNote = 'AKIA' + 'IOSFODNN7' + 'EXAMPLE';

    const res = await app.inject({
      method: 'POST',
      url: `/api/web/g/a4-dismiss-grp/secrets/${openRow!.id}/dismiss`,
      headers: { 'content-type': 'application/json', 'x-parche-csrf': '1' },
      cookies: { parche_session: ownerSession },
      payload: { reason: 'other', note: secretNote },
    });

    expect(res.statusCode).toBe(422);
    expect(res.json<{ error: string }>().error).toBe('secret_in_note');
    expect(res.body).not.toContain(secretNote);
    expect(res.body).not.toContain('fp4secretno1');

    expect(logOutput).not.toContain(secretNote);
    expect(logOutput).not.toContain('fp4secretno1');
    expect(stdoutWrites).not.toContain(secretNote);
    expect(stdoutWrites).not.toContain('fp4secretno1');
  });
});

// ---------------------------------------------------------------------------
// PARCHE-014 (Q5) — un descarte sobrevive a la salida de su creador. La fila
// de `dismissed` sigue visible/revocable con `byFormerMember: true`, y si la
// fila de `users` llega a faltar (defensivo), `by` cae a la etiqueta de
// respaldo sin romper el endpoint ni perder la entrada.
// ---------------------------------------------------------------------------
describe('GET .../secrets — dismissed: autor ex-miembro y fallback sin fila de users (Q5)', () => {
  let ctx: Awaited<ReturnType<typeof setup>>;

  beforeEach(async () => {
    ctx = await setup();
  });

  afterEach(async () => {
    await ctx.cleanup();
  });

  it('un descarte creado por alguien luego removido del grupo sigue en dismissed con byFormerMember:true y by legible', async () => {
    const author = seedWebUser(ctx.app, { email: 'author@secrets.test', name: 'Autora Ejemplo' });
    seedMember(ctx.app, { groupSlug: 'secrets-grp', userId: author.userId, role: 'admin' });

    ctx.app.db
      .insert(secretDismissals)
      .values({
        groupId: ctx.group.groupId,
        fingerprint: 'abc123def456', // fingerprint de ctx.openRow
        kind: 'aws-access-key',
        reason: 'dummy',
        createdBy: author.userId,
        createdAt: new Date().toISOString(),
      })
      .run();

    // La removemos del grupo (tombstone, nunca DELETE).
    const grp = ctx.app.db
      .select({ id: groups.id })
      .from(groups)
      .where(eq(groups.slug, 'secrets-grp'))
      .get();
    ctx.app.db
      .update(members)
      .set({ removedAt: new Date().toISOString() })
      .where(and(eq(members.groupId, grp!.id), eq(members.userId, author.userId)))
      .run();

    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/web/g/secrets-grp/secrets',
      cookies: { parche_session: ctx.ownerSession },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{
      dismissed: {
        items: Array<{ by: string; byFormerMember: boolean; kind: string; reason: string }>;
      };
    }>();
    expect(body.dismissed.items).toHaveLength(1);
    expect(body.dismissed.items[0]?.by).toBe('Autora Ejemplo');
    expect(body.dismissed.items[0]?.byFormerMember).toBe(true);
  });

  it('un descarte cuya fila de users falta no rompe el endpoint ni oculta la entrada (fallback label, defensivo)', async () => {
    // Insertamos el descarte con un created_by que no existe en `users`,
    // saltándonos momentáneamente la FK (PRAGMA foreign_keys = ON está activo
    // en producción; esto simula una fila huérfana histórica/defensiva, no un
    // camino alcanzable por la API — el endpoint de dismiss siempre usa un
    // webUser.id válido).
    ctx.app.rawDb.pragma('foreign_keys = OFF');
    try {
      ctx.app.rawDb
        .prepare(
          `INSERT INTO secret_dismissals (group_id, fingerprint, kind, reason, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          ctx.group.groupId,
          'abc123def456',
          'aws-access-key',
          'dummy',
          'no-such-user-id',
          new Date().toISOString(),
        );
    } finally {
      ctx.app.rawDb.pragma('foreign_keys = ON');
    }

    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/web/g/secrets-grp/secrets',
      cookies: { parche_session: ctx.ownerSession },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{
      dismissed: { items: Array<{ by: string; byFormerMember: boolean }> };
    }>();
    expect(body.dismissed.items).toHaveLength(1);
    // Etiqueta de respaldo — nunca null/undefined, nunca cae el endpoint.
    expect(body.dismissed.items[0]?.by).toBe('Usuario desconocido');
    // Sin fila en members tampoco, byFormerMember también cae a "ex-miembro".
    expect(body.dismissed.items[0]?.byFormerMember).toBe(true);
  });
});
