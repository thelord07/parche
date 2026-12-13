/*
 * parche — tema antes del primer render (PARCHE-015).
 * Script EXTERNO y síncrono a propósito: la CSP de parche es script-src 'self'
 * (sin 'unsafe-inline' ni hash), así que no puede ir inline en index.html.
 * Lee la elección guardada; si no hay o localStorage falla, sigue al sistema.
 * La lógica debe coincidir con web/src/lib/theme.ts (THEME_STORAGE_KEY).
 */
(() => {
  let theme = null;
  try {
    const saved = window.localStorage.getItem('parche-theme');
    if (saved === 'light' || saved === 'dark') theme = saved;
  } catch (_e) {
    theme = null;
  }
  if (!theme) {
    try {
      theme = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    } catch (_e) {
      theme = 'dark';
    }
  }
  document.documentElement.setAttribute('data-theme', theme);
})();
