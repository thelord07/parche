/**
 * Shell de las páginas de grupo (/g/:slug/*) — PARCHE-015, según Dashboard.dc /
 * Nota.dc / Movil*.dc del canvas.
 *
 * Regla de oro: el shell NO pide datos por su cuenta. Cada página le pasa lo
 * que ya cargó (grupo, rol, usuario, cuántos grupos tiene, conteos, temas), y
 * un ítem de navegación sin destino real o sin dato real simplemente no se
 * dibuja. Así, por ejemplo, editor/reader nunca disparan GET /secrets (R4 de
 * PARCHE-012): "Seguridad" solo aparece cuando la página trae el conteo real.
 *
 * Móvil (≤ 768 px): la barra lateral se oculta por CSS y se abre como panel
 * (role="dialog", aria-modal) desde el botón de la barra superior: foco
 * atrapado, Esc y el fondo la cierran, y el foco vuelve al botón.
 */
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { TopicsNode } from '../api.ts';
import { Logo } from './logo.tsx';
import { ThemeToggle } from './theme-toggle.tsx';
import { VaultTree } from './vault-tree.tsx';

export type ShellSection = 'resumen' | 'miembros' | 'nota' | 'conflicto' | 'invitar';

export interface AppShellProps {
  slug: string;
  groupName: string;
  /** Rol del usuario en el grupo; decide "Invitar" y "Seguridad". */
  role?: string;
  user?: { email: string; name?: string };
  /** Cuántos grupos tiene el usuario (de GET /me). >1 → el selector lleva a Inicio. */
  groupCount?: number;
  current: ShellSection;
  /** Migas después del nombre del grupo. */
  crumbs?: Array<{ label: string; href?: string }>;
  /** Conflictos abiertos (summary.conflicts). 0/undefined → el ítem no aparece. */
  conflicts?: number;
  /**
   * Hallazgos de secretos abiertos (open.total de GET /secrets). Solo lo pasa
   * la página que ya trae ese GET (el dashboard, owner/admin). undefined → el
   * ítem "Seguridad" no aparece.
   */
  securityCount?: number;
  /** Temas reales de GET /topics. Vacío/undefined → la sección no aparece. */
  topics?: TopicsNode[];
  /** Notas del vault (summary.notes), solo si la página ya lo tiene. */
  noteCount?: number;
  /**
   * Árbol del vault en la barra lateral (GET /tree). Invitar lo apaga: es un
   * formulario de admin que no carga datos del grupo.
   */
  showVault?: boolean;
  children: ReactNode;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

function canInvite(role?: string): boolean {
  return role === 'owner' || role === 'admin';
}

function NavIcon({ d }: { d: string }) {
  return (
    <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export function AppShell({
  slug,
  groupName,
  role,
  user,
  groupCount,
  current,
  crumbs = [],
  conflicts,
  securityCount,
  topics,
  noteCount,
  showVault = true,
  children,
}: AppShellProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const sideRef = useRef<HTMLElement>(null);

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
    menuBtnRef.current?.focus();
  }, []);

  // Foco al abrir + trampa de foco + Esc mientras el panel está abierto.
  useEffect(() => {
    if (!drawerOpen) return;
    const side = sideRef.current;
    const first = side?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeDrawer();
        return;
      }
      if (e.key !== 'Tab' || !side) return;
      const items = Array.from(side.querySelectorAll<HTMLElement>(FOCUSABLE));
      const firstEl = items[0];
      const lastEl = items[items.length - 1];
      if (!firstEl || !lastEl) return;
      const active = document.activeElement;
      if (e.shiftKey && (active === firstEl || !side.contains(active))) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && (active === lastEl || !side.contains(active))) {
        e.preventDefault();
        firstEl.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [drawerOpen, closeDrawer]);

  const base = `/g/${slug}`;
  const showConflicts = (conflicts ?? 0) > 0;
  const showSecurity = canInvite(role) && securityCount !== undefined;
  const showTopics = (topics?.length ?? 0) > 0;
  const showInvite = canInvite(role) && current !== 'invitar' && current !== 'miembros';
  const initial = (user?.email || '?')[0]?.toUpperCase() ?? '?';

  const onNavigate = () => {
    if (drawerOpen) setDrawerOpen(false);
  };

  const groupMark = (
    <>
      <span className="gmark" aria-hidden="true">
        {groupName.slice(0, 2).toUpperCase()}
      </span>
      <span className="gname">{groupName}</span>
    </>
  );

  return (
    <div className="app-shell">
      {drawerOpen && <div className="drawer-scrim" aria-hidden="true" onClick={closeDrawer} />}
      <aside
        ref={sideRef}
        className={`side${drawerOpen ? ' is-drawer' : ''}`}
        aria-label="Navegación del parche"
        {...(drawerOpen ? { role: 'dialog', 'aria-modal': true } : {})}
      >
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <Link to="/" aria-label="parche, inicio" style={{ lineHeight: 0 }} onClick={onNavigate}>
            <Logo height={24} />
          </Link>
          {drawerOpen && (
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              aria-label="Cerrar menú"
              onClick={closeDrawer}
            >
              <NavIcon d="M6 6l12 12M18 6L6 18" />
            </button>
          )}
        </div>

        {(groupCount ?? 1) > 1 ? (
          <Link to="/" className="switcher" title="Cambiar de parche" onClick={onNavigate}>
            {groupMark}
          </Link>
        ) : (
          <div className="switcher" style={{ cursor: 'default' }}>
            {groupMark}
          </div>
        )}

        <nav className="nav" aria-label="Secciones">
          <Link
            to={base}
            className={`nav-item side-nav-link${current === 'resumen' ? ' is-active' : ''}`}
            aria-current={current === 'resumen' ? 'page' : undefined}
            onClick={onNavigate}
          >
            <NavIcon d="M4 5h16M4 12h16M4 19h10" />
            <span className="grow">Resumen</span>
          </Link>
          <Link
            to={`${base}/miembros`}
            className={`nav-item side-nav-link${current === 'miembros' ? ' is-active' : ''}`}
            aria-current={current === 'miembros' ? 'page' : undefined}
            onClick={onNavigate}
          >
            <NavIcon d="M16 19v-1a4 4 0 0 0-8 0v1M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z" />
            <span className="grow">Miembros</span>
          </Link>
          {showSecurity && (
            <a href={`${base}#seguridad`} className="nav-item side-nav-link" onClick={onNavigate}>
              <NavIcon d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z" />
              <span className="grow">Seguridad</span>
              {(securityCount ?? 0) > 0 && (
                <span className="pill-count b-danger">
                  {securityCount}
                  <span className="sr-only"> abiertos</span>
                </span>
              )}
            </a>
          )}
          {showConflicts && (
            <a href={`${base}#conflictos`} className="nav-item side-nav-link" onClick={onNavigate}>
              <NavIcon d="M7 4v10M17 10v10M7 14a5 5 0 0 0 5 5h5M17 10a5 5 0 0 0-5-5H7" />
              <span className="grow">Conflictos</span>
              <span className="pill-count b-warn">
                {conflicts}
                <span className="sr-only"> abiertos</span>
              </span>
            </a>
          )}
        </nav>

        {showVault && (
          <section aria-label="Vault" className="nav">
            <div className="nav-h row" style={{ justifyContent: 'space-between' }}>
              <span className="eyebrow">Vault</span>
              {noteCount !== undefined && <span className="count">{noteCount}</span>}
            </div>
            <VaultTree slug={slug} />
          </section>
        )}

        {showTopics && (
          <section aria-label="Temas" className="nav">
            <div className="nav-h">
              <span className="eyebrow">Temas</span>
            </div>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {(topics ?? []).map((t) => (
                <li key={t.tag} className="tree-row" style={{ cursor: 'default' }}>
                  <span className="dot" aria-hidden="true" />
                  <span className="grow">{t.tag}</span>
                  <span className="count">{t.count}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="side-foot">
          {user && (
            <>
              <span className="av" aria-hidden="true">
                {initial}
              </span>
              <span className="who mono" title={user.name || user.email}>
                {user.email}
              </span>
            </>
          )}
          <ThemeToggle />
        </div>
      </aside>

      <div className="main">
        <div className="topbar">
          <button
            ref={menuBtnRef}
            type="button"
            className="btn btn-ghost btn-icon btn-sm menu-btn"
            aria-label="Abrir menú"
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen(true)}
          >
            <NavIcon d="M4 6h16M4 12h16M4 18h16" />
          </button>
          <nav className="crumbs" aria-label="Migas">
            {crumbs.length > 0 ? (
              <Link to={base} className="crumb-text">
                {groupName}
              </Link>
            ) : (
              <span className="cur crumb-text">{groupName}</span>
            )}
            {crumbs.map((c) => (
              <span key={c.href ?? c.label} style={{ display: 'contents' }}>
                <span className="faint" aria-hidden="true">
                  /
                </span>
                {c.href ? (
                  <Link to={c.href} className="crumb-text">
                    {c.label}
                  </Link>
                ) : (
                  <span className="cur crumb-text">{c.label}</span>
                )}
              </span>
            ))}
          </nav>
          <span className="grow" />
          {showInvite && (
            <Link to={`${base}/invitar`} className="btn btn-primary btn-sm">
              <NavIcon d="M12 5v14M5 12h14" />
              Invitar
            </Link>
          )}
        </div>
        <div className="content">{children}</div>
      </div>
    </div>
  );
}

/** Lo que el shell necesita de GET /me, tolerante a respuestas parciales. */
export interface ShellMe {
  user: { email: string; name?: string };
  groupCount: number;
  group?: { name: string; role: string };
}

export function toShellMe(
  meData: {
    user: { email: string; name?: string };
    groups?: Array<{ slug: string; name: string; role: string }>;
  },
  slug: string | undefined,
): ShellMe {
  const groups = meData.groups ?? [];
  const group = groups.find((g) => g.slug === slug);
  return {
    user: { email: meData.user.email, name: meData.user.name },
    groupCount: groups.length,
    group: group ? { name: group.name, role: group.role } : undefined,
  };
}
