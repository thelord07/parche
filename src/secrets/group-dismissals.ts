/**
 * secrets/group-dismissals.ts — PARCHE-014 (S7/C.2).
 *
 * Lookup ACOTADO de descartes de grupo para el gate de `PUT /api/blob/:hash`
 * (blobs.ts): un descarte creado desde la web ("No es un secreto") exime ese
 * fingerprint en TODO el grupo, igual que la cabecera `X-Parche-Secret-Allow`
 * — mismo criterio, dos orígenes (§A2/C.2 del ticket).
 *
 * `MAX_DISMISSAL_LOOKUP` es una constante LOCAL, deliberadamente NO
 * reutilizada de `MAX_FINDINGS_IN_RESPONSE` (scan-blob.ts) ni de
 * `MAX_FINDINGS_PER_PATH` (scan-path.ts): significan cosas distintas y
 * acoplarlas es cómo se vuelve a romper (revisión ronda 1).
 *
 * Qué cuenta el tope — y qué NO (condición de aprobación 1 del humano,
 * 2026-12-12): cuenta los fingerprints DISTINTOS encontrados en ESTE blob
 * que la cabecera no cubre ya — una propiedad del contenido del request, NO
 * del grupo. El `IN` de la query lo llena el blob, nunca los descartes del
 * grupo: un grupo con miles de descartes legítimos no afecta en absoluto el
 * tope, el número de parámetros ni el coste de la query (resuelta por el
 * índice único parcial `secret_dismissals_live_idx`).
 *
 * `scanText` de core no tiene tope de hallazgos — por encima de
 * `MAX_DISMISSAL_LOOKUP` NO se hace la query (se trataría como un `IN` con
 * potencialmente miles de parámetros → `SQLITE_MAX_VARIABLE_NUMBER` → 500 en
 * un endpoint de sync) y se falla CERRADO: se trata como "no todos
 * permitidos", nunca como "todos permitidos por defecto".
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { AppDb } from '../db/client.js';
import { secretDismissals } from '../db/schema.js';

/** Ver cabecera del módulo — no reutilizar en otro contexto. */
export const MAX_DISMISSAL_LOOKUP = 100;

export interface GroupDismissalLookupResult {
  /** Subconjunto de `candidateFingerprints` con un descarte vivo en el grupo. */
  dismissed: Set<string>;
  /**
   * `true` cuando `candidateFingerprints.size > MAX_DISMISSAL_LOOKUP`: la
   * query NO se ejecutó (fail-closed) — el caller debe tratar esto como
   * "ninguno permitido por esta vía", nunca lanzar ni devolver 500.
   */
  tooMany: boolean;
}

/**
 * Busca, en UNA sola query, cuáles de `candidateFingerprints` tienen un
 * descarte vivo en `groupId`. `candidateFingerprints` debe ser el `Set`
 * deduplicado de fingerprints de ESTE blob que la cabecera de allowlist NO
 * cubre ya (nunca los fingerprints del grupo completo).
 */
export function lookupGroupDismissals(
  db: AppDb,
  groupId: string,
  candidateFingerprints: Set<string>,
): GroupDismissalLookupResult {
  if (candidateFingerprints.size === 0) {
    return { dismissed: new Set(), tooMany: false };
  }
  if (candidateFingerprints.size > MAX_DISMISSAL_LOOKUP) {
    return { dismissed: new Set(), tooMany: true };
  }

  const rows = db
    .select({ fingerprint: secretDismissals.fingerprint })
    .from(secretDismissals)
    .where(
      and(
        eq(secretDismissals.groupId, groupId),
        inArray(secretDismissals.fingerprint, [...candidateFingerprints]),
        isNull(secretDismissals.revokedAt),
      ),
    )
    .all();

  return { dismissed: new Set(rows.map((r) => r.fingerprint)), tooMany: false };
}
