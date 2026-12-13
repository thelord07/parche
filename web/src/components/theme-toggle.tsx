import { useTheme } from '../lib/theme.ts';

/** Botón que alterna claro/oscuro. El aria-label dice a qué tema cambia. */
export function ThemeToggle() {
  const { theme, toggle } = useTheme();
  const next = theme === 'dark' ? 'claro' : 'oscuro';
  return (
    <button
      type="button"
      className="btn btn-ghost btn-icon btn-sm"
      onClick={toggle}
      aria-label={`Cambiar a tema ${next}`}
      title={`Cambiar a tema ${next}`}
    >
      {theme === 'dark' ? (
        // sol: indica que pasará a claro
        <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      ) : (
        // luna: indica que pasará a oscuro
        <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
        </svg>
      )}
    </button>
  );
}
