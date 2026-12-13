# Changelog

Cambios notables de parche. Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/).

## [0.3.0] — 2026-12-13 — PARCHE-016: rediseño 2/4, lectura de notas

### Añadido
- **Callouts** `> [!tipo] Título` (`note`, `tip`, `warning`, `danger`; alias como `info`,
  `important`, `caution`, `error`; tipo desconocido → `note`). Con `+`/`-` son plegables
  (`details`/`summary`).
- **Código** con resaltado en el servidor (highlight.js core con ts/js, json, bash, sql,
  yaml, md, python, diff, css y html registrados a mano, sin autodetección; un lenguaje
  desconocido sale como texto plano). Cabecera con lenguaje y nombre de archivo
  (```` ```ts ruta/archivo.ts ````), números de línea aparte y botón **Copiar** (texto plano).
  Colores de los tokens `--code-*`.
- **Mermaid**: los bloques ```` ```mermaid ```` se dibujan en el navegador con `mermaid`
  cargado de forma diferida (chunk aparte, solo en notas con diagramas, mismo origen).
  `securityLevel: 'strict'`, `htmlLabels: false`; esas claves y el tema quedan bloqueados
  frente a `%%{init}%%`. El SVG pasa por DOMPurify (perfil SVG, sin `foreignObject`,
  `script`, enlaces ni `on*`). Si falla, se ve el código con "no se pudo dibujar el
  diagrama". Se redibuja al cambiar de tema. Layout `dagre` por defecto (mermaid 12 usa
  `elk`, un chunk de 1,5 MB): un flowchart descarga ~850 KB diferidos.
- **Tareas** `- [ ]`/`- [x]` de solo lectura (`span role="checkbox"`, sin `<input>`) y
  **notas al pie** `[^1]` (`markdown-it-footnote`), con ids de prefijo fijo `h-fn-…`.
- **Índice "En esta nota"**: h2–h4 llevan `id="h-<slug>"` único; `GET …/note` devuelve
  `toc` (máximo 200 entradas) y la columna derecha, fija al hacer scroll, resalta la
  sección visible. En móvil es plegable.
- **Vista previa de wikilinks**: `GET /api/web/g/:slug/preview?path=` (mismos permisos que
  `/note`; título, resumen, tipo y fecha de `file_meta`, nunca el cuerpo; rate limit de
  120/min por sesión). Tarjeta al pasar el ratón (con retardo) o al enfocar con teclado;
  Esc la cierra; no aparece en pantallas táctiles; caché en memoria por sesión. Si la nota
  tiene hallazgos de secretos abiertos, el resumen se oculta a todos; owner/admin ven
  además "contiene posibles secretos" y para editor/reader la respuesta es idéntica a la de
  una nota sin resumen. **Solo protege el preview**: `GET …/note` sigue devolviendo
  `meta.summary` (y el cuerpo) a todos los miembros, así que comparando ambos se puede
  deducir que hay hallazgos abiertos (sin filtrar valor ni fingerprint: A4 se cumple).
  Ocultar a editor/reader las notas con hallazgos abiertos queda para otro ticket.
- **Notas incrustadas** `![[nota]]` y `![[nota#Sección]]`: profundidad 1 (A→B→A se corta a
  enlace), máximo 8 por nota y 64 KB por nota de origen, recorte a 20 KB con "… ver nota
  completa", enlace muerto si no existe. Pasan por el mismo `renderNote` y el mismo saneado.
- **Enlaces salientes · N** en la columna derecha, con los que no existen marcados;
  `GET …/note` devuelve `outlinks`. `[[nota#Sección]]` enlaza al heading.

### Cambiado
- Allowlist del saneado del servidor (`src/meta/render.ts`): `class` se filtra por etiqueta
  (`allowedClasses`; en `span` solo `hljs-*` y las clases propias del renderer), los valores
  enumerados (`data-callout`, `role`, `aria-*`) y los `id`/`href="#…"` se validan por valor o
  patrón y se quitan si no cuadran. Nuevas etiquetas: `div`, `details`, `summary`, `sup`,
  `section` y `s` (tachado). La CSP no cambia.
- Límites de CPU en el render: ids de encabezado deduplicados en tiempo lineal, callouts sin
  `splice` en bucle, notas sin footnotes a partir de 300 referencias, bloques de código de
  más de 64 KB (o 256 KB por nota) sin resaltado, y como mucho 200 enlaces salientes.
  `target`, `rel` y `align` solo admiten valores fijos.
- Cambios de comportamiento aceptados:
  - un enlace de fragmento escrito a mano (`[x](#foo)`) pasa a `#` si no apunta a un ancla
    `#h-…` de la nota (los ids de la página quedan fuera del alcance de la nota);
  - una nota con más de 300 referencias `[^n]` se renderiza sin notas al pie (el texto
    queda como enlaces de referencia normales);
  - un bloque de código de más de 64 KB (o pasados 256 KB resaltados en la misma nota) se
    muestra sin colores, como texto plano con cabecera y números de línea.
- Backlinks como tarjetas ("Notas que enlazan aquí") y wikilinks con el estilo del canvas.
- Los ids propios de la página de nota pasan a `nota-…` (`h-…` queda para los de la nota).
- El escaneo estático XSS de la web cubre todos los sumideros de HTML y admite exactamente
  dos con nombre: `note-article.tsx` y `mermaid-figure.tsx`.

### Dependencias
- `highlight.js` 11.12.0 y `markdown-it-footnote` 4.0.0 (servidor); `mermaid` 12.4.1 y
  `dompurify` 3.5.1 (web, empaquetadas por Vite). Versiones fijas; `pnpm audit` no reporta
  avisos en ninguna de ellas.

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
