/**
 * PARCHE-012 — aviso de secretos en el dashboard (solo owner/admin, A5/R4).
 * GET nunca devuelve `fingerprint`, `line` ni el valor del secreto (A4):
 * solo `id` (opaco), `path`, `kind` y fechas.
 *
 * PARCHE-014 (A2/§2 del plan) — "No es un secreto" (descarte) es un hecho de
 * GRUPO por `(group_id, fingerprint)`, no del hallazgo puntual. NO se
 * materializa ningún estado nuevo en `secret_findings`: `open` y
 * `pendingRotation` excluyen con un filtro derivado (`NOT EXISTS` contra
 * `secret_dismissals`, predicado `notDismissed`) cualquier fila cuyo
 * fingerprint tenga un descarte vivo (`revoked_at IS NULL`). La fila de
 * `secret_findings` nunca se oculta en la base, solo en esta superficie de
 * lectura — auditoría intacta, "nunca borrar/ocultar datos" de CLAUDE.md.
 * `revoke` (más abajo) es el único camino para que ese fingerprint vuelva a
 * `open`/`pendingRotation`, y es inmediato porque el filtro es derivado (no
 * hace falta esperar al siguiente escaneo).
 */

import { scanText } from '@chamba/core';
import { and, desc, eq, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { csrfHook } from '../../auth/csrf.js';
import { requireWebGroup } from '../../auth/require-web-group.js';
import type { WebUser } from '../../auth/web-session.js';
import type { AppDb } from '../../db/client.js';
import { files, secretDismissals, secretFindings } from '../../db/schema.js';
import { nodeHash } from '../../secrets/node-hash.js';

const ITEMS_LIMIT = 200;

/** PARCHE-014 (S2/revisión ronda 1 #4) — cap de `dismissed.items[].paths`. */
const PATHS_LIMIT = 20;

const DISMISS_REASONS = ['dummy', 'test', 'false_positive', 'other'] as const;

/** Rate limit de lectura — igual patrón que group-read.ts / members.ts */
const RL_READ = {
  config: {
    rateLimit: {
      max: 300,
      timeWindow: '1 minute',
      keyGenerator: (req: { cookies: Record<string, string | undefined> }) =>
        req.cookies?.parche_session ?? 'anon',
    },
  },
};

/** Rate limit de escritura — igual patrón que members.ts */
const RL_WRITE = {
  config: {
    rateLimit: {
      max: 30,
      timeWindow: '1 minute',
      keyGenerator: (req: { cookies: Record<string, string | undefined> }) =>
        req.cookies?.parche_session ?? 'anon',
    },
  },
};

const idParamSchema = z.object({ id: z.coerce.number().int().positive() });
const dismissalIdParamSchema = z.object({ dismissalId: z.coerce.number().int().positive() });

const dismissBodySchema = z.object({
  reason: z.enum(DISMISS_REASONS),
  note: z.string().max(200).optional(),
});

export function isOwnerOrAdmin(role: string): boolean {
  return role === 'owner' || role === 'admin';
}

/**
 * PARCHE-013 (A11) — un hallazgo cerrado por `rules_update` (contenido sin
 * tocar, solo dejó de matchear una regla) nunca pide rotar nada: se excluye
 * de las TRES queries de `pendingRotation` (items, count y total) para que
 * el badge y la lista cuenten siempre lo mismo.
 */
const notRulesUpdate = or(
  isNull(secretFindings.resolvedReason),
  ne(secretFindings.resolvedReason, 'rules_update'),
);

/**
 * PARCHE-014 (A2/§2) — excluye cualquier hallazgo cuyo fingerprint tenga un
 * descarte vivo. Se COMPONE (nunca reemplaza) con `notRulesUpdate` en
 * `pendingRotation`: si se aplicara a 5 de las 6 queries, el badge y la
 * lista dejarían de cuadrar — el mismo bug que 013 arregló.
 */
const notDismissed = sql`NOT EXISTS (
  SELECT 1 FROM ${secretDismissals}
  WHERE ${secretDismissals.groupId} = ${secretFindings.groupId}
    AND ${secretDismissals.fingerprint} = ${secretFindings.fingerprint}
    AND ${secretDismissals.revokedAt} IS NULL
)`;

/**
 * PARCHE-016 (Q3) — ¿la ruta viva tiene algún hallazgo ABIERTO? Mismo criterio
 * que la lista `open` de `GET /secrets`: sin `resolved_at`, archivo vivo y sin
 * descarte de grupo vivo. Devuelve solo un booleano: nunca kind, línea ni
 * fingerprint (A4). Quien lo llame decide si el rol puede saberlo.
 */
export function hasOpenSecretFindings(db: AppDb, groupId: string, path: string): boolean {
  const row = db
    .select({ id: secretFindings.id })
    .from(secretFindings)
    .innerJoin(
      files,
      and(eq(files.groupId, secretFindings.groupId), eq(files.path, secretFindings.path)),
    )
    .where(
      and(
        eq(secretFindings.groupId, groupId),
        eq(secretFindings.path, path),
        isNull(secretFindings.resolvedAt),
        isNotNull(files.headHash),
        notDismissed,
      ),
    )
    .limit(1)
    .get();
  return row !== undefined;
}

interface DismissedItemRow {
  dismissalId: number;
  kind: string;
  reason: string;
  note: string | null;
  fingerprint: string;
  createdAt: string;
  userName: string | null;
  byFormerMember: 0 | 1;
  totalLive: number;
}

interface PathRow {
  fingerprint: string;
  path: string;
  cnt: number;
}

export async function secretsRoutes(app: FastifyInstance): Promise<void> {
  // -------------------------------------------------------------------------
  // GET /api/web/g/:slug/secrets
  // -------------------------------------------------------------------------
  app.get<{ Params: { slug: string } }>(
    '/api/web/g/:slug/secrets',
    { preHandler: [requireWebGroup('read')], ...RL_READ },
    async (request, reply) => {
      const { groupId, role } = request.webGroup!;

      // A5 — equivale a can(role,'invite'), explícito para que la intención se lea.
      if (!isOwnerOrAdmin(role)) {
        return reply.status(403).send({ error: 'forbidden' });
      }

      // open: resolved_at IS NULL, la ruta sigue viva y NO está descartado (A2).
      const openRows = app.db
        .select({
          id: secretFindings.id,
          path: secretFindings.path,
          kind: secretFindings.kind,
          since: secretFindings.foundAt,
        })
        .from(secretFindings)
        .innerJoin(
          files,
          and(eq(files.groupId, secretFindings.groupId), eq(files.path, secretFindings.path)),
        )
        .where(
          and(
            eq(secretFindings.groupId, groupId),
            isNull(secretFindings.resolvedAt),
            isNotNull(files.headHash),
            notDismissed,
          ),
        )
        .orderBy(desc(secretFindings.foundAt))
        .limit(ITEMS_LIMIT + 1)
        .all();

      const openHasMore = openRows.length > ITEMS_LIMIT;
      const openItems = openHasMore ? openRows.slice(0, ITEMS_LIMIT) : openRows;

      const openCountRow = app.db
        .select({ count: sql<number>`COUNT(DISTINCT ${secretFindings.path})` })
        .from(secretFindings)
        .innerJoin(
          files,
          and(eq(files.groupId, secretFindings.groupId), eq(files.path, secretFindings.path)),
        )
        .where(
          and(
            eq(secretFindings.groupId, groupId),
            isNull(secretFindings.resolvedAt),
            isNotNull(files.headHash),
            notDismissed,
          ),
        )
        .get();

      // Total row (finding) count for this list — lets the front compute exactly
      // how many items are hidden beyond ITEMS_LIMIT ("y N más…"), unlike `count`
      // above which is DISTINCT paths, not item rows.
      const openTotalRow = app.db
        .select({ total: sql<number>`COUNT(*)` })
        .from(secretFindings)
        .innerJoin(
          files,
          and(eq(files.groupId, secretFindings.groupId), eq(files.path, secretFindings.path)),
        )
        .where(
          and(
            eq(secretFindings.groupId, groupId),
            isNull(secretFindings.resolvedAt),
            isNotNull(files.headHash),
            notDismissed,
          ),
        )
        .get();

      // pendingRotation: ya resuelto pero sin acuse — incluye rutas borradas (D2).
      // Se compone con notDismissed (A2) Y notRulesUpdate (A11) — nunca se
      // reemplaza el filtro existente.
      const pendingRows = app.db
        .select({
          id: secretFindings.id,
          path: secretFindings.path,
          kind: secretFindings.kind,
          since: secretFindings.foundAt,
          resolvedAt: secretFindings.resolvedAt,
        })
        .from(secretFindings)
        .where(
          and(
            eq(secretFindings.groupId, groupId),
            isNotNull(secretFindings.resolvedAt),
            isNull(secretFindings.acknowledgedAt),
            notRulesUpdate,
            notDismissed,
          ),
        )
        .orderBy(desc(secretFindings.resolvedAt))
        .limit(ITEMS_LIMIT + 1)
        .all();

      const pendingHasMore = pendingRows.length > ITEMS_LIMIT;
      const pendingItems = pendingHasMore ? pendingRows.slice(0, ITEMS_LIMIT) : pendingRows;

      const pendingCountRow = app.db
        .select({ count: sql<number>`COUNT(DISTINCT ${secretFindings.path})` })
        .from(secretFindings)
        .where(
          and(
            eq(secretFindings.groupId, groupId),
            isNotNull(secretFindings.resolvedAt),
            isNull(secretFindings.acknowledgedAt),
            notRulesUpdate,
            notDismissed,
          ),
        )
        .get();

      const pendingTotalRow = app.db
        .select({ total: sql<number>`COUNT(*)` })
        .from(secretFindings)
        .where(
          and(
            eq(secretFindings.groupId, groupId),
            isNotNull(secretFindings.resolvedAt),
            isNull(secretFindings.acknowledgedAt),
            notRulesUpdate,
            notDismissed,
          ),
        )
        .get();

      // ---------------------------------------------------------------------
      // dismissed — PARCHE-014 (A2/D4). Semántica distinta de open/pendingRotation
      // (documentado explícitamente — revisión ronda 1): aquí no hay "notas"
      // que contar aparte de los descartes mismos, así que `count` y `total`
      // son el MISMO número (descartes vivos del grupo); `total` existe solo
      // para que la forma sea homogénea con las otras dos listas.
      //
      // Dos queries nuevas (opción (a) del plan, window functions): la de
      // `items` lleva `COUNT(*) OVER()` para derivar el total sin una query
      // aparte, y la de `paths` agrupa TODA la página de una vez (nunca una
      // query por descarte). Total de queries del endpoint: 6 + 2 = 8 (≤ 9).
      // ---------------------------------------------------------------------
      const dismissedRows = app.db.all<DismissedItemRow>(sql`
        SELECT
          ${secretDismissals.id} AS dismissalId,
          ${secretDismissals.kind} AS kind,
          ${secretDismissals.reason} AS reason,
          ${secretDismissals.note} AS note,
          ${secretDismissals.fingerprint} AS fingerprint,
          ${secretDismissals.createdAt} AS createdAt,
          u.name AS userName,
          CASE WHEN m.user_id IS NULL THEN 1 ELSE 0 END AS byFormerMember,
          COUNT(*) OVER () AS totalLive
        FROM ${secretDismissals}
        LEFT JOIN users u ON u.id = ${secretDismissals.createdBy}
        LEFT JOIN members m
          ON m.group_id = ${secretDismissals.groupId}
          AND m.user_id = ${secretDismissals.createdBy}
          AND m.removed_at IS NULL
        WHERE ${secretDismissals.groupId} = ${groupId}
          AND ${secretDismissals.revokedAt} IS NULL
        ORDER BY ${secretDismissals.createdAt} DESC
        LIMIT ${ITEMS_LIMIT + 1}
      `);

      const dismissedHasMore = dismissedRows.length > ITEMS_LIMIT;
      const dismissedPage = dismissedHasMore ? dismissedRows.slice(0, ITEMS_LIMIT) : dismissedRows;
      const dismissedTotalLive = dismissedRows[0]?.totalLive ?? 0;

      // Una sola query, agrupada para TODA la página de descartes — nunca una
      // query por descarte. Cap de 20 por fingerprint EN SQL vía ROW_NUMBER,
      // con DISTINCT path (dos hallazgos del mismo fingerprint en kinds
      // distintos no deben contar la misma nota dos veces) y
      // COUNT(*) OVER (...) para derivar morePaths sin una segunda pasada.
      const pathsByFingerprint = new Map<string, { paths: string[]; morePaths: number }>();
      if (dismissedPage.length > 0) {
        const fingerprints = [...new Set(dismissedPage.map((r) => r.fingerprint))];
        const placeholders = sql.join(
          fingerprints.map((fp) => sql`${fp}`),
          sql`, `,
        );
        const pathRows = app.db.all<PathRow>(sql`
          WITH live_paths AS (
            SELECT DISTINCT ${secretFindings.fingerprint} AS fingerprint, ${secretFindings.path} AS path
            FROM ${secretFindings}
            INNER JOIN ${files}
              ON ${files.groupId} = ${secretFindings.groupId}
              AND ${files.path} = ${secretFindings.path}
            WHERE ${secretFindings.groupId} = ${groupId}
              AND ${secretFindings.fingerprint} IN (${placeholders})
              AND ${files.headHash} IS NOT NULL
          ),
          ranked AS (
            SELECT fingerprint, path,
              ROW_NUMBER() OVER (PARTITION BY fingerprint ORDER BY path) AS rn,
              COUNT(*) OVER (PARTITION BY fingerprint) AS cnt
            FROM live_paths
          )
          SELECT fingerprint, path, cnt
          FROM ranked
          WHERE rn <= ${PATHS_LIMIT}
        `);

        for (const row of pathRows) {
          const entry = pathsByFingerprint.get(row.fingerprint) ?? { paths: [], morePaths: 0 };
          entry.paths.push(row.path);
          entry.morePaths = Math.max(row.cnt - PATHS_LIMIT, 0);
          pathsByFingerprint.set(row.fingerprint, entry);
        }
      }

      const dismissedItems = dismissedPage.map((row) => {
        const pathInfo = pathsByFingerprint.get(row.fingerprint) ?? { paths: [], morePaths: 0 };
        return {
          dismissalId: row.dismissalId,
          kind: row.kind,
          reason: row.reason,
          note: row.note,
          // Q5 — nunca romper por un autor ausente: etiqueta de respaldo.
          by: row.userName ?? 'Usuario desconocido',
          byFormerMember: row.byFormerMember === 1,
          at: row.createdAt,
          paths: pathInfo.paths,
          morePaths: pathInfo.morePaths,
        };
      });

      return reply.status(200).send({
        open: {
          count: openCountRow?.count ?? 0,
          items: openItems,
          hasMore: openHasMore,
          total: openTotalRow?.total ?? openItems.length,
        },
        pendingRotation: {
          count: pendingCountRow?.count ?? 0,
          items: pendingItems,
          hasMore: pendingHasMore,
          total: pendingTotalRow?.total ?? pendingItems.length,
        },
        dismissed: {
          count: dismissedTotalLive,
          items: dismissedItems,
          hasMore: dismissedHasMore,
          total: dismissedTotalLive,
        },
      });
    },
  );

  // -------------------------------------------------------------------------
  // POST /api/web/g/:slug/secrets/:id/ack — "Ya roté la credencial"
  // Idempotente, UPDATE únicamente (nunca borra).
  //
  // PARCHE-014 (B4/S5) — un hallazgo con resolved_at IS NULL (todavía en el
  // head vivo) nunca puede "ya rotarse": 409 `still_present`. El chequeo va
  // ESTRICTAMENTE AL FINAL de la cadena (después de 401/404/403/400/404-de-
  // fila) para no crear un existence oracle — un `editor` o un extraño no
  // debe poder distinguir "existe pero está abierto" de "no existe".
  // -------------------------------------------------------------------------
  app.post<{ Params: { slug: string; id: string } }>(
    '/api/web/g/:slug/secrets/:id/ack',
    { preHandler: [csrfHook, requireWebGroup('read')], ...RL_WRITE },
    async (request, reply) => {
      const { groupId, role } = request.webGroup!;
      const webUser = request.webUser as WebUser;

      if (!isOwnerOrAdmin(role)) {
        return reply.status(403).send({ error: 'forbidden' });
      }

      const parsed = idParamSchema.safeParse(request.params);
      if (!parsed.success) {
        return reply.status(400).send({ error: 'invalid_id' });
      }
      const { id } = parsed.data;

      const row = app.db
        .select({
          id: secretFindings.id,
          resolvedAt: secretFindings.resolvedAt,
          acknowledgedAt: secretFindings.acknowledgedAt,
        })
        .from(secretFindings)
        .where(and(eq(secretFindings.id, id), eq(secretFindings.groupId, groupId)))
        .get();

      if (!row) {
        return reply.status(404).send({ error: 'not_found' });
      }

      // S5 — último chequeo de la cadena, después del 404 de la fila.
      if (row.resolvedAt === null) {
        return reply.status(409).send({
          error: 'still_present',
          message: 'el valor sigue en la nota; quítalo o descártalo',
        });
      }

      // Idempotente: un re-ack no cambia acknowledged_at.
      if (row.acknowledgedAt === null) {
        const now = new Date().toISOString();
        app.db
          .update(secretFindings)
          .set({ acknowledgedAt: now, acknowledgedBy: webUser.id })
          .where(and(eq(secretFindings.id, id), eq(secretFindings.groupId, groupId)))
          .run();
      }

      return reply.status(200).send({ ok: true });
    },
  );

  // -------------------------------------------------------------------------
  // POST /api/web/g/:slug/secrets/:id/dismiss — "No es un secreto" (PARCHE-014).
  //
  // Orden EXACTO (no negociable — revisión rondas 1 y 2):
  //  0. rol primero (403), antes de parsear nada.
  //  1. body (zod) → 400.
  //  2. :id (zod) → 400.
  //  3. lookup del hallazgo por (id, groupId) → 404. Funciona sobre hallazgos
  //     abiertos Y pendingRotation (Q6) — nunca filtra por resolved_at y
  //     nunca escribe en secret_findings.
  //  4. scanText de la `note` FUERA de cualquier transacción (async; la
  //     transacción síncrona de better-sqlite3 no admite await dentro).
  //  5. transacción síncrona: leer descarte vivo o insertar.
  // -------------------------------------------------------------------------
  app.post<{ Params: { slug: string; id: string }; Body: unknown }>(
    '/api/web/g/:slug/secrets/:id/dismiss',
    { preHandler: [csrfHook, requireWebGroup('read')], ...RL_WRITE },
    async (request, reply) => {
      const { groupId, role } = request.webGroup!;
      const webUser = request.webUser as WebUser;

      // Paso 0 — rol antes de cualquier otra cosa.
      if (!isOwnerOrAdmin(role)) {
        return reply.status(403).send({ error: 'forbidden' });
      }

      // Paso 1 — body.
      const bodyParsed = dismissBodySchema.safeParse(request.body);
      if (!bodyParsed.success) {
        return reply.status(400).send({ error: 'invalid_body' });
      }
      const { reason, note } = bodyParsed.data;

      // Paso 2 — :id.
      const idParsed = idParamSchema.safeParse(request.params);
      if (!idParsed.success) {
        return reply.status(400).send({ error: 'invalid_id' });
      }
      const { id } = idParsed.data;

      // Paso 3 — lookup. Sin filtro por resolved_at (Q6: también vale sobre
      // pendingRotation). fingerprint/kind nunca viajan de vuelta.
      const finding = app.db
        .select({ fingerprint: secretFindings.fingerprint, kind: secretFindings.kind })
        .from(secretFindings)
        .where(and(eq(secretFindings.id, id), eq(secretFindings.groupId, groupId)))
        .get();

      if (!finding) {
        return reply.status(404).send({ error: 'not_found' });
      }
      const { fingerprint, kind } = finding;

      // Paso 4 — escaneo de la nota, fuera de la transacción. La `note`
      // nunca se repite en el cuerpo del 422 ni se loguea.
      const noteFindings = await scanText({ hash: nodeHash }, note ?? '', 'dismissal-note');
      if (noteFindings.length > 0) {
        return reply.status(422).send({ error: 'secret_in_note' });
      }

      const now = new Date().toISOString();

      // Paso 5 — transacción síncrona: leer-entonces-insertar. Idempotente:
      // si ya hay un descarte vivo para (group_id, fingerprint), se devuelve
      // su dismissalId/reason existentes, sin pisarlos.
      //
      // Recibe el handle de db explícito (nunca cierra sobre `app.db`): dentro
      // de la transacción debe leer con `tx`, no con la conexión de fuera,
      // para ver sus propias escrituras y no pisar el aislamiento que da
      // better-sqlite3 (una transacción síncrona por proceso).
      function readLiveDismissal(dbHandle: Pick<AppDb, 'select'>) {
        return dbHandle
          .select({
            id: secretDismissals.id,
            reason: secretDismissals.reason,
          })
          .from(secretDismissals)
          .where(
            and(
              eq(secretDismissals.groupId, groupId),
              eq(secretDismissals.fingerprint, fingerprint),
              isNull(secretDismissals.revokedAt),
            ),
          )
          .get();
      }

      let result: { dismissalId: number; reason: string; alreadyDismissed: boolean };
      try {
        result = app.db.transaction((tx) => {
          const existing = readLiveDismissal(tx);
          if (existing) {
            return { dismissalId: existing.id, reason: existing.reason, alreadyDismissed: true };
          }

          const [inserted] = tx
            .insert(secretDismissals)
            .values({
              groupId,
              fingerprint,
              kind,
              reason,
              note: note ?? null,
              createdBy: webUser.id,
              createdAt: now,
            })
            .returning({ id: secretDismissals.id })
            .all();

          return { dismissalId: inserted!.id, reason, alreadyDismissed: false };
        });
      } catch (err: unknown) {
        // Red de seguridad (revisión ronda 1) — cubre SOLO la carrera del
        // índice único parcial `(group_id,fingerprint) WHERE revoked_at IS
        // NULL`: si el archivo se comparte en modo WAL con otro proceso (CLI
        // de admin, otro contenedor) y ese otro proceso inserta el mismo
        // descarte vivo primero, esto no es un 500 — es "ya estaba
        // descartado", se re-lee y se devuelve su dismissalId. No cubre
        // SQLITE_BUSY: un lock de escritura concurrente de otro proceso
        // sigue propagando como 500 — a propósito, sin retry loop aquí.
        const msg = err instanceof Error ? err.message : String(err);
        if (
          !msg.includes('SQLITE_CONSTRAINT_UNIQUE') &&
          !msg.includes('UNIQUE constraint failed')
        ) {
          throw err;
        }
        const existing = readLiveDismissal(app.db);
        if (!existing) {
          // Carrera resuelta por una revocación concurrente — reintentable;
          // nunca un 500 por una condición transitoria.
          throw err;
        }
        result = { dismissalId: existing.id, reason: existing.reason, alreadyDismissed: true };
      }

      return reply.status(200).send({
        dismissalId: result.dismissalId,
        reason: result.reason,
        alreadyDismissed: result.alreadyDismissed,
        ok: true,
      });
    },
  );

  // -------------------------------------------------------------------------
  // POST /api/web/g/:slug/secrets/dismissals/:dismissalId/revoke (PARCHE-014).
  //
  // Cadena exacta (revisión ronda 2): csrfHook → requireWebGroup('read')
  // (401/404) → isOwnerOrAdmin (403) → zod de :dismissalId (400) → lookup
  // (404) → UPDATE revoked_at. Cualquier owner/admin del grupo puede
  // revocar, no solo quien creó el descarte (decisión Q2) — created_by
  // queda para auditoría.
  //
  // SOLO UPDATE revoked_at. Nunca escribe en secret_findings (ver cabecera
  // del módulo y S4 del plan): el revoke solo conoce (group_id,
  // fingerprint), y ese fingerprint puede tener filas resueltas-sin-acuse
  // que NUNCA tuvieron que ver con este descarte (p. ej. una rotación real
  // preexistente que comparte el mismo valor de juguete). Consecuencia
  // aceptada y documentada: una fila que quedó resuelta mientras estaba
  // descartada reaparece en "Pendiente rotar" tras el revoke — ruido
  // conocido, no un bug; se cierra con el acuse manual de la persona.
  // -------------------------------------------------------------------------
  app.post<{ Params: { slug: string; dismissalId: string } }>(
    '/api/web/g/:slug/secrets/dismissals/:dismissalId/revoke',
    { preHandler: [csrfHook, requireWebGroup('read')], ...RL_WRITE },
    async (request, reply) => {
      const { groupId, role } = request.webGroup!;

      if (!isOwnerOrAdmin(role)) {
        return reply.status(403).send({ error: 'forbidden' });
      }

      const parsed = dismissalIdParamSchema.safeParse(request.params);
      if (!parsed.success) {
        return reply.status(400).send({ error: 'invalid_id' });
      }
      const { dismissalId } = parsed.data;

      const row = app.db
        .select({ id: secretDismissals.id, revokedAt: secretDismissals.revokedAt })
        .from(secretDismissals)
        .where(and(eq(secretDismissals.id, dismissalId), eq(secretDismissals.groupId, groupId)))
        .get();

      if (!row) {
        return reply.status(404).send({ error: 'not_found' });
      }

      // Idempotente: ya revocado no cambia revoked_at.
      if (row.revokedAt === null) {
        const now = new Date().toISOString();
        app.db
          .update(secretDismissals)
          .set({ revokedAt: now })
          .where(and(eq(secretDismissals.id, dismissalId), eq(secretDismissals.groupId, groupId)))
          .run();
      }

      return reply.status(200).send({ ok: true });
    },
  );
}
