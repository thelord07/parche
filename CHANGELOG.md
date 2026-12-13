# Changelog

Cambios notables de parche. Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/).

## [0.2.0] — 2026-12-13 — PARCHE-015: rediseño base visual y shell (solo `web/`)

### Añadido
- Temas oscuro y claro con los tokens del canvas de diseño; naranja de marca `#FF7600`.
  Botón para alternar en la barra lateral y en la cabecera; la elección se guarda en
  `localStorage` (`parche-theme`) y, sin elección, se sigue a `prefers-color-scheme`
  (también si el sistema cambia mientras la página está abierta).
- `web/public/theme-init.js`: aplica el tema antes del primer render, sin parpadeo. Es un
  archivo externo porque la CSP es `script-src 'self'`; la CSP no cambia.
- Shell de las páginas de grupo (`/g/:slug/*`): barra lateral con selector de grupo,
  Resumen, Miembros, Seguridad (solo owner/admin y con el conteo real), Conflictos (solo
  si hay), árbol del vault, Temas (solo si la API devuelve), usuario y tema; barra
  superior con migas e "Invitar" (owner/admin).
- Panel móvil (≤ 768 px) con foco atrapado, Esc y fondo para cerrar.
- Estados de pantalla: vacío, cargando (skeleton), error y sin permiso.
- Logo vectorial de Joys en línea, una variante por tema; favicon v3 (claro/oscuro).

### Cambiado
- Reskin de Entrar, Auth, Unirse, Inicio, Nuevo, Invitar, Dashboard, Miembros, Conflicto
  y el marco de Nota. El cuerpo de la nota se renderiza igual.
- Tokens CSS renombrados sin alias: `--text`→`--fg`, `--muted`→`--fg-muted`,
  `--card`/`--bg2`→`--surface`, `--warn-text`→`--warn`, `--ok-text`→`--ok`,
  `--accent-link-hover`→`--accent-fg`.
- `:focus-visible` usa `--focus`; contraste AA medido en ambos temas.

### Quitado
- "by chamba" de la cabecera.
