/**
 * PARCHE-016 — rutas de lectura de notas:
 *   GET /api/web/g/:slug/note     → toc, outlinks y embeds (blobs reales en disco)
 *   GET /api/web/g/:slug/preview  → hovercard: permisos, nunca el cuerpo, regla Q3
 */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { blobRefs, changes, files, secretDismissals, secretFindings } from '../../db/schema.js';
import { FilesystemStorage } from '../../storage/filesystem-storage.js';
import {
  cleanupDir,
  makeApp,
  makeTempDataDir,
  seedGroupWithDevice,
  seedMember,
  seedWebSession,
  seedWebUser,
  withWebFixture,
} from '../../test-helpers.js';

const SLUG = 'lectura';
/** Marker that only appears in note bodies: it must never come back from /preview. */
const BODY_MARKER = 'CUERPO-PRIVADO-7f3a';

function sha256hex(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

async function setup() {
  const dataDir = await makeTempDataDir();
  const { webDir, cleanup: webCleanup } = await withWebFixture();
  const app = await makeApp(dataDir, {}, { webDir });
  await app.ready();
  const storage = new FilesystemStorage(dataDir, 20 * 1024 * 1024);

  const device = await seedGroupWithDevice(app, { slug: SLUG });
  // second group, to check cross-group isolation
  await seedGroupWithDevice(app, { slug: 'otro' });

  const session = (email: string, role: string | null, group = SLUG) => {
    // A group has exactly one owner (unique index): reuse the seeded one.
    if (role === 'owner' && group === SLUG) return seedWebSession(app, device.userId);
    const u = seedWebUser(app, { email });
    if (role) seedMember(app, { groupSlug: group, userId: u.userId, role });
    return seedWebSession(app, u.userId);
  };

  let seq = 0;
  const seedNote = async (path: string, content: string) => {
    seq += 1;
    const hash = sha256hex(content);
    await storage.put(hash, Buffer.from(content, 'utf8'));
    app.db.insert(blobRefs).values({ groupId: device.groupId, hash }).onConflictDoNothing().run();
    app.db
      .insert(files)
      .values({
        groupId: device.groupId,
        path,
        pathKey: path.toLowerCase(),
        headHash: hash,
        headSeq: seq,
      })
      .onConflictDoUpdate({
        target: [files.groupId, files.path],
        set: { headHash: hash, headSeq: seq },
      })
      .run();
    app.db
      .insert(changes)
      .values({
        groupId: device.groupId,
        seq,
        path,
        hash,
        userId: device.userId,
        deviceId: device.deviceId,
        at: `2026-12-13T10:00:${String(seq).padStart(2, '0')}.000Z`,
      })
      .run();
    return hash;
  };

  const seedFinding = (path: string, hash: string, fingerprint: string, resolved = false) =>
    app.db
      .insert(secretFindings)
      .values({
        groupId: device.groupId,
        path,
        hash,
        kind: 'aws-access-key',
        fingerprint,
        foundAt: new Date().toISOString(),
        resolvedAt: resolved ? new Date().toISOString() : null,
        acknowledgedAt: null,
        acknowledgedBy: null,
      })
      .run();

  return {
    app,
    device,
    session,
    seedNote,
    seedFinding,
    cleanup: async () => {
      await app.close();
      await cleanupDir(dataDir);
      await webCleanup();
    },
  };
}

type Ctx = Awaited<ReturnType<typeof setup>>;

async function get(ctx: Ctx, url: string, session?: string) {
  return ctx.app.inject({
    method: 'GET',
    url,
    ...(session ? { cookies: { parche_session: session } } : {}),
  });
}

describe('GET /note — toc, outlinks, embeds (PARCHE-016)', () => {
  let ctx: Ctx;
  beforeEach(async () => {
    ctx = await setup();
  });
  afterEach(async () => {
    await ctx.cleanup();
  });

  it('returns toc with unique prefixed ids and outlinks marking dead targets', async () => {
    await ctx.seedNote('b.md', '# B\n\nB');
    await ctx.seedNote('a.md', '# A\n\n## Uno\n\n## Uno\n\n[[b]] [[fantasma]]');
    const res = await get(
      ctx,
      `/api/web/g/${SLUG}/note?path=a.md`,
      ctx.session('r@x.test', 'reader'),
    );
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.toc).toEqual([
      { level: 2, text: 'Uno', id: 'h-uno' },
      { level: 2, text: 'Uno', id: 'h-uno-2' },
    ]);
    expect(body.outlinks).toEqual([
      { target: 'b', path: 'b.md', exists: true },
      { target: 'fantasma', path: null, exists: false },
    ]);
  });

  it('no headings → toc []', async () => {
    await ctx.seedNote('plana.md', 'solo un párrafo');
    const res = await get(
      ctx,
      `/api/web/g/${SLUG}/note?path=plana.md`,
      ctx.session('r@x.test', 'reader'),
    );
    expect(res.json().toc).toEqual([]);
  });

  it('embeds a section of another live note, sanitized, and cuts A→B→A', async () => {
    await ctx.seedNote(
      'b.md',
      '# B\n\n## Sección\n\nde B <script>alert(1)</script> <img src=x onerror=alert(1)>\n\n![[a]]\n\n## Otra\n\nfuera',
    );
    await ctx.seedNote('a.md', '# A\n\n![[b#Sección]]');
    const res = await get(
      ctx,
      `/api/web/g/${SLUG}/note?path=a.md`,
      ctx.session('r@x.test', 'reader'),
    );
    const html: string = res.json().html;
    expect(html).toContain('class="embed-note"');
    expect(html).toContain('de B');
    expect(html).not.toContain('fuera');
    expect(html).not.toMatch(/<script[\s>]/i);
    expect(html).not.toMatch(/<img[^>]*onerror/i);
    // B's ![[a]] is a link, not a second box
    expect(html.match(/class="embed-note"/g)).toHaveLength(1);
    expect(html).toContain('href="/g/lectura/n/a.md"');
  });

  it('never embeds a note from another group or a tombstoned one', async () => {
    await ctx.seedNote('a.md', '![[borrada]]');
    // tombstone
    ctx.app.db
      .insert(files)
      .values({
        groupId: ctx.device.groupId,
        path: 'borrada.md',
        pathKey: 'borrada.md',
        headHash: null,
        headSeq: 99,
      })
      .run();
    const res = await get(
      ctx,
      `/api/web/g/${SLUG}/note?path=a.md`,
      ctx.session('r@x.test', 'reader'),
    );
    const html: string = res.json().html;
    expect(html).not.toContain('embed-note');
    expect(html).toContain('wl-dead');
  });
});

describe('GET /preview (PARCHE-016)', () => {
  let ctx: Ctx;
  beforeEach(async () => {
    ctx = await setup();
  });
  afterEach(async () => {
    await ctx.cleanup();
  });

  const url = (path: string, slug = SLUG) =>
    `/api/web/g/${slug}/preview?path=${encodeURIComponent(path)}`;

  it('returns path, title, summary, type and updatedAt — never the body', async () => {
    await ctx.seedNote(
      'n.md',
      `---\ntitle: Nota N\ntype: decision\nsummary: Resumen corto\n---\n# N\n\n${BODY_MARKER}`,
    );
    const res = await get(ctx, url('n.md'), ctx.session('r@x.test', 'reader'));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      path: 'n.md',
      title: 'Nota N',
      summary: 'Resumen corto',
      type: 'decision',
      updatedAt: '2026-12-13T10:00:01.000Z',
    });
    expect(res.body).not.toContain(BODY_MARKER);
  });

  it('the summary taken from the first paragraph is not the full body', async () => {
    await ctx.seedNote('n.md', `# N\n\nPrimer párrafo.\n\n${BODY_MARKER}`);
    const res = await get(ctx, url('n.md'), ctx.session('r@x.test', 'reader'));
    expect(res.json().summary).toBe('Primer párrafo.');
    expect(res.body).not.toContain(BODY_MARKER);
  });

  it('401 without session', async () => {
    await ctx.seedNote('n.md', '# N');
    expect((await get(ctx, url('n.md'))).statusCode).toBe(401);
  });

  it('404 for a member of another group, and for a nonexistent group', async () => {
    await ctx.seedNote('n.md', '# N');
    const outsider = ctx.session('o@x.test', 'admin', 'otro');
    expect((await get(ctx, url('n.md'), outsider)).statusCode).toBe(404);
    expect((await get(ctx, url('n.md', 'no-existe'), outsider)).statusCode).toBe(404);
  });

  it('404 for a missing path or a tombstoned note; 400 for an unsafe path', async () => {
    const s = ctx.session('r@x.test', 'reader');
    expect((await get(ctx, url('nada.md'), s)).statusCode).toBe(404);
    ctx.app.db
      .insert(files)
      .values({
        groupId: ctx.device.groupId,
        path: 'muerta.md',
        pathKey: 'muerta.md',
        headHash: null,
        headSeq: 50,
      })
      .run();
    expect((await get(ctx, url('muerta.md'), s)).statusCode).toBe(404);
    expect((await get(ctx, url('../etc/passwd'), s)).statusCode).toBe(400);
  });

  describe('Q3 — notes with open secret findings', () => {
    it('owner/admin: title + secrets:"open", summary hidden', async () => {
      const hash = await ctx.seedNote('leak.md', '# Con secreto\n\nResumen que no debe salir.');
      ctx.seedFinding('leak.md', hash, 'fp-1');
      for (const role of ['owner', 'admin']) {
        const res = await get(ctx, url('leak.md'), ctx.session(`${role}@x.test`, role));
        expect(res.json()).toEqual({
          path: 'leak.md',
          title: 'Con secreto',
          summary: null,
          type: null,
          updatedAt: '2026-12-13T10:00:01.000Z',
          secrets: 'open',
        });
        expect(res.body).not.toContain('fp-1');
        expect(res.body).not.toContain('aws');
      }
    });

    it('editor/reader: indistinguishable from a note without summary', async () => {
      const hash = await ctx.seedNote('leak.md', '# Con secreto\n\nResumen que no debe salir.');
      ctx.seedFinding('leak.md', hash, 'fp-1');
      await ctx.seedNote('vacia.md', '# Sin resumen');
      for (const role of ['editor', 'reader']) {
        const s = ctx.session(`${role}@x.test`, role);
        const withSecret = (await get(ctx, url('leak.md'), s)).json();
        const withoutSummary = (await get(ctx, url('vacia.md'), s)).json();
        expect(Object.keys(withSecret).sort()).toEqual(Object.keys(withoutSummary).sort());
        expect(withSecret.summary).toBeNull();
        expect(withoutSummary.summary).toBeNull();
        expect(withSecret).not.toHaveProperty('secrets');
        expect(withSecret).not.toHaveProperty('hasSecrets');
      }
    });

    it('resolved or group-dismissed findings do not hide the summary', async () => {
      const h1 = await ctx.seedNote('resuelta.md', '# R\n\nResumen R.');
      ctx.seedFinding('resuelta.md', h1, 'fp-r', true);
      const h2 = await ctx.seedNote('descartada.md', '# D\n\nResumen D.');
      ctx.seedFinding('descartada.md', h2, 'fp-d');
      ctx.app.db
        .insert(secretDismissals)
        .values({
          groupId: ctx.device.groupId,
          fingerprint: 'fp-d',
          kind: 'aws-access-key',
          reason: 'dummy',
          createdBy: ctx.device.userId,
          createdAt: new Date().toISOString(),
        })
        .run();
      const s = ctx.session('owner2@x.test', 'owner');
      const r = (await get(ctx, url('resuelta.md'), s)).json();
      const d = (await get(ctx, url('descartada.md'), s)).json();
      expect(r.summary).toBe('Resumen R.');
      expect(r).not.toHaveProperty('secrets');
      expect(d.summary).toBe('Resumen D.');
      expect(d).not.toHaveProperty('secrets');
    });
  });
});
