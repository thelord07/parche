import { Link } from 'react-router-dom';
import { Logo } from './logo.tsx';
import { ThemeToggle } from './theme-toggle.tsx';

interface HeaderProps {
  user?: { email: string };
  breadcrumb?: Array<{ label: string; href?: string }>;
}

/**
 * Barra superior de las páginas fuera de grupo (/entrar, /auth, /j/:codigo,
 * /, /nuevo) — sin barra lateral (PARCHE-015, Entrar/Inicio del canvas).
 * Las páginas de grupo usan AppShell.
 */
export function Header({ user, breadcrumb }: HeaderProps) {
  return (
    <header className="site-header">
      <div className="crumbs" style={{ minWidth: 0 }}>
        <Link to="/" aria-label="parche, inicio" style={{ flexShrink: 0, lineHeight: 0 }}>
          <Logo />
        </Link>
        {breadcrumb?.map((crumb, i) => (
          /* header-crumb-mid: hidden below 640 px via theme.css so only the last
             segment (deepest path) is shown on narrow screens. */
          <span
            key={crumb.label}
            className={
              breadcrumb.length > 1 && i < breadcrumb.length - 1 ? 'header-crumb-mid' : undefined
            }
            style={{ display: 'contents' }}
          >
            <span className="faint" aria-hidden="true">
              /
            </span>
            {crumb.href ? (
              <Link to={crumb.href} className="crumb-text">
                {crumb.label}
              </Link>
            ) : (
              <span className="crumb-text muted">{crumb.label}</span>
            )}
          </span>
        ))}
      </div>
      <div className="row" style={{ gap: 10, flexShrink: 0 }}>
        {user && (
          <>
            {/* header-email: hidden below 640 px via theme.css, keeping only the avatar chip */}
            <span className="header-email mono muted" style={{ fontSize: 12 }}>
              {user.email}
            </span>
            <span className="av av-lg" aria-hidden="true">
              {user.email[0]?.toUpperCase()}
            </span>
          </>
        )}
        <ThemeToggle />
      </div>
    </header>
  );
}
