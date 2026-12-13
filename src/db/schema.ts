import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

// ---------------------------------------------------------------------------
// groups
// ---------------------------------------------------------------------------

export const groups = sqliteTable('groups', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  seqCounter: integer('seq_counter').notNull().default(0),
  createdAt: text('created_at').notNull(),
});

// ---------------------------------------------------------------------------
// users
// ---------------------------------------------------------------------------

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerifiedAt: text('email_verified_at'),
  createdAt: text('created_at').notNull(),
});

// ---------------------------------------------------------------------------
// members — PK (group_id, user_id)
// Partial unique index enforces a single live owner per group.
// ---------------------------------------------------------------------------

export const members = sqliteTable(
  'members',
  {
    groupId: text('group_id')
      .notNull()
      .references(() => groups.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    role: text('role').notNull(),
    createdAt: text('created_at').notNull(),
    removedAt: text('removed_at'),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.userId] }),
    // One live owner per group: UNIQUE(group_id) WHERE role = 'owner' AND removed_at IS NULL
    uniqueIndex('members_one_owner_idx')
      .on(t.groupId)
      .where(sql`${t.role} = 'owner' AND ${t.removedAt} IS NULL`),
  ],
);

// ---------------------------------------------------------------------------
// devices — only token_hash is stored, never the plain token
// ---------------------------------------------------------------------------

export const devices = sqliteTable('devices', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id),
  groupId: text('group_id')
    .notNull()
    .references(() => groups.id),
  label: text('label').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  createdAt: text('created_at').notNull(),
  lastSeenAt: text('last_seen_at'),
  revokedAt: text('revoked_at'),
});

// ---------------------------------------------------------------------------
// invites — only code_hash is stored, never the plain code
// code_hint: first 4 chars of the plain code for display (XXXX-••••)
// ---------------------------------------------------------------------------

export const invites = sqliteTable('invites', {
  id: text('id').primaryKey(),
  groupId: text('group_id')
    .notNull()
    .references(() => groups.id),
  codeHash: text('code_hash').notNull().unique(),
  codeHint: text('code_hint'),
  role: text('role').notNull(),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id),
  expiresAt: text('expires_at'),
  maxUses: integer('max_uses'),
  uses: integer('uses').notNull().default(0),
  revokedAt: text('revoked_at'),
  createdAt: text('created_at').notNull(),
});

// ---------------------------------------------------------------------------
// files — PK (group_id, path); head_hash NULL = tombstone
// head_seq >= 1: every file row is created by an actual push entry
// ---------------------------------------------------------------------------

export const files = sqliteTable(
  'files',
  {
    groupId: text('group_id')
      .notNull()
      .references(() => groups.id),
    path: text('path').notNull(),
    pathKey: text('path_key').notNull(),
    headHash: text('head_hash'),
    headSeq: integer('head_seq').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.path] }),
    index('files_group_path_key_idx').on(t.groupId, t.pathKey),
    check('files_head_seq_check', sql`${t.headSeq} >= 1`),
  ],
);

// ---------------------------------------------------------------------------
// changes — append-only; PK (group_id, seq); seq >= 1
// ---------------------------------------------------------------------------

export const changes = sqliteTable(
  'changes',
  {
    groupId: text('group_id')
      .notNull()
      .references(() => groups.id),
    seq: integer('seq').notNull(),
    path: text('path').notNull(),
    hash: text('hash'),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id),
    at: text('at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.seq] }),
    check('changes_seq_check', sql`${t.seq} >= 1`),
  ],
);

// ---------------------------------------------------------------------------
// sessions — web session (cookie parche_session); only token_hash stored
// ---------------------------------------------------------------------------

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id),
  tokenHash: text('token_hash').notNull().unique(),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  revokedAt: text('revoked_at'),
  lastSeenAt: text('last_seen_at'),
});

// ---------------------------------------------------------------------------
// magic_links — single-use auth tokens; only token_hash stored
// ---------------------------------------------------------------------------

export const magicLinks = sqliteTable('magic_links', {
  id: text('id').primaryKey(),
  email: text('email').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  usedAt: text('used_at'),
  ip: text('ip'),
});

// ---------------------------------------------------------------------------
// blob_refs — tracks which group uploaded/uses each blob hash
// ---------------------------------------------------------------------------

export const blobRefs = sqliteTable(
  'blob_refs',
  {
    groupId: text('group_id')
      .notNull()
      .references(() => groups.id),
    hash: text('hash').notNull(),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.hash] })],
);

// ---------------------------------------------------------------------------
// file_meta — extracted metadata per live file (one row per path, head hash)
// ---------------------------------------------------------------------------

export const fileMeta = sqliteTable(
  'file_meta',
  {
    groupId: text('group_id').notNull(),
    path: text('path').notNull(),
    hash: text('hash').notNull(),
    title: text('title'),
    summary: text('summary'),
    type: text('type'),
    tagsJson: text('tags_json'),
    workItem: text('work_item'),
    project: text('project'),
    conflictOf: text('conflict_of'),
    conflictBase: text('conflict_base'),
    linksJson: text('links_json'),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.path] }),
    index('file_meta_group_idx').on(t.groupId),
    index('file_meta_conflict_idx').on(t.groupId, t.conflictOf),
  ],
);

// ---------------------------------------------------------------------------
// secret_findings — PARCHE-012 (ENMIENDA v2 D2). Un hallazgo por
// (group_id, path, kind, fingerprint); reabre si el secreto reaparece.
// resolved_at: el head de esa ruta pasó a un blob sin ese hallazgo (o tombstone).
// resolved_reason (PARCHE-013, D2): motivo del cierre — 'rules_update' cuando
// el cierre fue por un cambio de reglas de @chamba/core (contenido sin tocar);
// `null` en todos los demás casos (insert, reopen, cierre normal). Ciclo de
// vida completo en src/secrets/scan-path.ts.
// acknowledged_at/by: la persona confirmó "ya roté la credencial" (solo UPDATE).
// ---------------------------------------------------------------------------

export const secretFindings = sqliteTable(
  'secret_findings',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    groupId: text('group_id').notNull(),
    path: text('path').notNull(),
    hash: text('hash').notNull(),
    kind: text('kind').notNull(),
    fingerprint: text('fingerprint').notNull(),
    foundAt: text('found_at').notNull(),
    resolvedAt: text('resolved_at'),
    resolvedReason: text('resolved_reason'),
    acknowledgedAt: text('acknowledged_at'),
    acknowledgedBy: text('acknowledged_by'),
  },
  (t) => [
    uniqueIndex('secret_findings_path_kind_fp_idx').on(t.groupId, t.path, t.kind, t.fingerprint),
    index('secret_findings_open_idx').on(t.groupId, t.resolvedAt),
    index('secret_findings_ack_idx').on(t.groupId, t.acknowledgedAt),
    // PARCHE-014 (S1/revisión ronda 1 #4) — los dos accesos nuevos que buscan
    // por fingerprint (dismissed.paths en secrets.ts y el lookup del gate en
    // group-dismissals.ts) no tienen hoy ningún índice utilizable: los tres
    // existentes arriba tienen (group_id, path, ...) o (group_id, resolved_at)
    // / (group_id, acknowledged_at) como prefijo, nunca fingerprint. Sin este
    // índice ambas queries terminan en SCAN TABLE. Aditivo (CREATE INDEX).
    index('secret_findings_group_fp_idx').on(t.groupId, t.fingerprint),
  ],
);

// ---------------------------------------------------------------------------
// secret_dismissals — PARCHE-014 (A1/A2). "No es un secreto": un descarte es
// un hecho de GRUPO por (group_id, fingerprint), no del hallazgo puntual — el
// mismo valor puede reaparecer en otra nota o en una versión futura de la
// misma, y sigue cubierto. NO se materializa ningún estado en
// `secret_findings`: `open`/`pendingRotation` (secrets.ts), el gate
// (blobs.ts/group-dismissals.ts) y la reconciliación (scan-path.ts) excluyen
// lo descartado con un filtro derivado (`NOT EXISTS`/`LEFT JOIN`) contra esta
// tabla. Decisión documentada en secrets.ts y scan-path.ts (§2 del plan).
//
// `revokedAt` NULL = descarte vivo. El índice único parcial de abajo permite
// re-descartar tras un revoke sin violar la unicidad. Revocar es siempre
// UPDATE, nunca DELETE (igual que el resto del esquema).
//
// `createdBy` lleva FK a `users` — divergencia consciente de
// `secretFindings.acknowledgedBy` (sin FK): aquí el `by` de `dismissed` hace
// JOIN contra `users`, `PRAGMA foreign_keys = ON` está activo (lo asserta
// migrate.test.ts) y los usuarios NUNCA se borran (la baja es
// `members.removedAt`), así que la FK no puede romper ninguna inserción
// legítima. No "unificar" con `acknowledgedBy` — son decisiones distintas.
// ---------------------------------------------------------------------------

export const secretDismissals = sqliteTable(
  'secret_dismissals',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    groupId: text('group_id')
      .notNull()
      .references(() => groups.id),
    fingerprint: text('fingerprint').notNull(),
    kind: text('kind').notNull(),
    reason: text('reason').notNull(),
    note: text('note'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: text('created_at').notNull(),
    revokedAt: text('revoked_at'),
  },
  (t) => [
    // Único entre los descartes VIVOS — permite re-descartar el mismo
    // fingerprint tras un revoke sin violar la unicidad (idiom ya probado en
    // este repo: members_one_owner_idx, 0000_mute_cassandra_nova.sql:85).
    uniqueIndex('secret_dismissals_live_idx')
      .on(t.groupId, t.fingerprint)
      .where(sql`${t.revokedAt} IS NULL`),
    // Para la lista "Ignorados" (filtra por grupo + vivos/revocados).
    index('secret_dismissals_group_idx').on(t.groupId, t.revokedAt),
    check(
      'secret_dismissals_reason_check',
      sql`${t.reason} IN ('dummy', 'test', 'false_positive', 'other')`,
    ),
    check('secret_dismissals_note_length_check', sql`length(${t.note}) <= 200`),
  ],
);

// ---------------------------------------------------------------------------
// secret_scan_state — equivalente de file_meta.hash para el escaneo de secretos:
// última (ruta, hash) ya escaneada por el backfill/hook, para que ambos sean
// idempotentes y O(cambios) en cada arranque.
// rules_version (PARCHE-013, D3): versión de @chamba/core con la que se
// escaneó por última vez esa ruta. Si difiere de la versión instalada (o es
// NULL), la ruta vuelve a entrar en el conjunto pendiente del backfill aunque
// el hash no haya cambiado — así las reglas nuevas se aplican también a
// archivos ya limpios, sin reescanear todo el vault en cada arranque.
// ---------------------------------------------------------------------------

export const secretScanState = sqliteTable(
  'secret_scan_state',
  {
    groupId: text('group_id').notNull(),
    path: text('path').notNull(),
    hash: text('hash').notNull(),
    rulesVersion: text('rules_version'),
    scannedAt: text('scanned_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.path] })],
);
