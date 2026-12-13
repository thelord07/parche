/**
 * SecretsBanner — aviso de secretos del dashboard (solo owner/admin).
 * Nunca renderiza fingerprint, línea ni el valor del secreto: solo
 * path · kind · fecha (PARCHE-012/A4).
 *
 * PARCHE-014 (D.1) — agrupa los hallazgos por nota en el cliente: una fila
 * por ruta ("`plans/…md` · 4 hallazgos: assignment ×2, openai-key ×2"),
 * expandible con <details>/<summary> nativo (operable por teclado sin
 * trabajo extra: Enter/Espacio en el <summary> enfocado).
 *
 * Esta misma banner la comparten `open` y `pendingRotation` — el botón de
 * ack ("Ya roté la credencial"/"Ya roté todas") solo aparece cuando
 * `showAck` es true (pendingRotation). "No es un secreto" (D.2/Q6) aparece
 * siempre, por hallazgo y por nota, en ambas listas.
 */

import { Link } from 'react-router-dom';
import type { SecretFindingItem } from '../api.ts';
import { timeAgo } from '../lib/time.ts';

interface NoteGroup {
  path: string;
  findings: SecretFindingItem[];
  kindCounts: Array<{ kind: string; count: number }>;
}

/** Agrupa por `path`, preservando el orden de primera aparición de `items`. */
function groupByPath(items: SecretFindingItem[]): NoteGroup[] {
  const order: string[] = [];
  const byPath = new Map<string, SecretFindingItem[]>();
  for (const item of items) {
    if (!byPath.has(item.path)) {
      order.push(item.path);
      byPath.set(item.path, []);
    }
    byPath.get(item.path)!.push(item);
  }
  return order.map((path) => {
    const findings = byPath.get(path)!;
    const kindOrder: string[] = [];
    const counts = new Map<string, number>();
    for (const f of findings) {
      if (!counts.has(f.kind)) kindOrder.push(f.kind);
      counts.set(f.kind, (counts.get(f.kind) ?? 0) + 1);
    }
    return {
      path,
      findings,
      kindCounts: kindOrder.map((kind) => ({ kind, count: counts.get(kind)! })),
    };
  });
}

export interface SecretsBannerProps {
  title: string;
  items: SecretFindingItem[];
  hasMore: boolean;
  total: number;
  slug: string;
  ariaLabel: string;
  /** Solo true para `pendingRotation` — en `open` el botón de ack no existe (S5/B.4). */
  showAck: boolean;
  /** Notas con una acción masiva en curso ("en toda la nota" / "Ya roté todas") — deshabilita sus botones mientras corre. */
  runningNotes: Set<string>;
  onAck?: (id: number) => void;
  onAckNote?: (path: string, ids: number[]) => void;
  onDismissFinding: (id: number, kind: string, path: string) => void;
  onDismissNote: (path: string, ids: number[]) => void;
}

export function SecretsBanner({
  title,
  items,
  hasMore,
  total,
  slug,
  ariaLabel,
  showAck,
  runningNotes,
  onAck,
  onAckNote,
  onDismissFinding,
  onDismissNote,
}: SecretsBannerProps) {
  if (items.length === 0) return null;

  const groups = groupByPath(items);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '12px 16px',
        border: '1px solid oklch(0.83 0.11 88 / 0.45)',
        borderRadius: 6,
        background: 'oklch(0.83 0.11 88 / 0.06)',
      }}
    >
      <span style={{ fontSize: 14 }}>
        <strong style={{ fontWeight: 600, color: 'var(--warn-text)' }}>{title}</strong>
      </span>
      <span style={{ fontSize: 13, color: 'var(--muted)' }}>
        Quitar el valor de la nota no lo borra del historial:{' '}
        <strong style={{ color: 'var(--warn-text)' }}>rota la credencial</strong>.
      </span>
      {hasMore && (
        <span style={{ fontSize: 12, color: 'var(--muted)' }}>
          Hay más hallazgos de los que se muestran; descártalos uno por uno.
        </span>
      )}
      <ul
        aria-label={ariaLabel}
        style={{
          margin: 0,
          padding: 0,
          listStyle: 'none',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        {groups.map((group) => {
          const ids = group.findings.map((f) => f.id);
          const running = runningNotes.has(group.path);
          const bulkDisabled = hasMore || running;
          const summaryText = `${group.path} · ${group.findings.length} hallazgo${group.findings.length > 1 ? 's' : ''}: ${group.kindCounts
            .map((kc) => `${kc.kind} ×${kc.count}`)
            .join(', ')}`;

          return (
            <li key={group.path} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <details>
                <summary style={{ fontSize: 13, cursor: 'pointer', color: 'var(--text)' }}>
                  {summaryText}
                </summary>
                <ul
                  style={{
                    margin: '6px 0 0',
                    padding: 0,
                    listStyle: 'none',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  {group.findings.map((item) => (
                    <li
                      key={item.id}
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        fontSize: 13,
                        paddingLeft: 12,
                      }}
                    >
                      <span>
                        {item.kind} · desde <span title={item.since}>{timeAgo(item.since)}</span>
                      </span>
                      <span style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => onDismissFinding(item.id, item.kind, item.path)}
                          style={secondaryBtnStyle}
                        >
                          No es un secreto
                        </button>
                        {showAck && (
                          <button
                            type="button"
                            onClick={() => onAck?.(item.id)}
                            style={secondaryBtnStyle}
                          >
                            Ya roté la credencial
                          </button>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: 8,
                  paddingLeft: 12,
                }}
              >
                <button
                  type="button"
                  disabled={bulkDisabled}
                  onClick={() => onDismissNote(group.path, ids)}
                  style={{ ...secondaryBtnStyle, opacity: bulkDisabled ? 0.5 : 1 }}
                >
                  No es un secreto (en toda la nota)
                </button>
                {showAck && (
                  <button
                    type="button"
                    disabled={bulkDisabled}
                    onClick={() => onAckNote?.(group.path, ids)}
                    style={{ ...secondaryBtnStyle, opacity: bulkDisabled ? 0.5 : 1 }}
                  >
                    Ya roté todas
                  </button>
                )}
                <Link
                  to={`/g/${slug}/n/${group.path}`}
                  style={{ fontSize: 12, color: 'var(--warn-text)', textDecoration: 'underline' }}
                >
                  Abrir la nota
                </Link>
              </div>
            </li>
          );
        })}
      </ul>
      {hasMore && (
        <span style={{ fontSize: 12, color: 'var(--muted)' }}>
          y {Math.max(total - items.length, 0)} más…
        </span>
      )}
    </div>
  );
}

const secondaryBtnStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  height: 26,
  padding: '0 8px',
  borderRadius: 5,
  border: '1px solid oklch(0.83 0.11 88 / 0.6)',
  background: 'transparent',
  color: 'var(--warn-text)',
  fontSize: 12,
  fontWeight: 600,
  cursor: 'pointer',
};
