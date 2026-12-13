/**
 * Estados de pantalla (PARCHE-015, Estados.dc del canvas): vacío, cargando
 * (skeleton), error y sin permiso. Solo presentación: el texto lo pone cada
 * página (las pruebas existentes buscan esos textos).
 */
import type { ReactNode } from 'react';

type StateKind = 'empty' | 'error' | 'locked';

const ICONS: Record<StateKind, string> = {
  empty: 'M4 7h16M4 12h16M4 17h10',
  error:
    'M12 8v5M12 16.5v.5M10.3 3.9L2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  locked: 'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z',
};

function StateBox({
  kind,
  title,
  children,
  action,
}: {
  kind: StateKind;
  title?: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const cls = kind === 'error' ? ' state-error' : kind === 'locked' ? ' state-locked' : '';
  return (
    <div className={`state${cls}`} role={kind === 'error' ? 'alert' : undefined}>
      <span className="state-icon" aria-hidden="true">
        <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
          <path d={ICONS[kind]} />
        </svg>
      </span>
      {title && <h2>{title}</h2>}
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function EmptyState(props: { title?: string; children?: ReactNode; action?: ReactNode }) {
  return <StateBox kind="empty" {...props} />;
}

export function ErrorState(props: { title?: string; children?: ReactNode; action?: ReactNode }) {
  return <StateBox kind="error" {...props} />;
}

export function NoAccess(props: { title?: string; children?: ReactNode; action?: ReactNode }) {
  return <StateBox kind="locked" {...props} />;
}

/** Skeleton de carga: unas líneas grises; anunciado como "Cargando…". */
export function LoadingSkeleton({ lines = 4 }: { lines?: number }) {
  return (
    <div
      role="status"
      aria-live="polite"
      style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '28px 24px' }}
    >
      <span className="sr-only">Cargando…</span>
      <div className="sk" style={{ height: 28, width: '40%' }} aria-hidden="true" />
      {Array.from({ length: lines }, (_, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: líneas decorativas fijas
          key={i}
          className="sk"
          style={{ height: 14, width: `${90 - i * 12}%` }}
          aria-hidden="true"
        />
      ))}
    </div>
  );
}
