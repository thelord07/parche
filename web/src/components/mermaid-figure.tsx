/** Mermaid diagrams inside a note (PARCHE-016).
 *
 *  SECOND — and last — audited HTML sink of the web (xss-static-scan.test.ts
 *  names exactly two: note-article.tsx and this file).
 *
 *  - The server only emits `<pre class="mermaid-src"><code>escaped source</code></pre>`.
 *  - `mermaid` and `dompurify` are loaded with dynamic `import()` ONLY when the
 *    note has such a block, so they live in their own chunks (never in the
 *    initial bundle), served from the same origin (CSP `script-src 'self'`).
 *  - mermaid runs with `securityLevel: 'strict'`, `htmlLabels: false`,
 *    `startOnLoad: false`; `secure` locks those keys (and the theme) so a
 *    `%%{init: …}%%` directive in the note cannot change them.
 *  - The SVG string goes through a private DOMPurify instance (SVG profile,
 *    no foreignObject / script / a / image, no on* handlers, hrefs only to
 *    `#fragments`) that returns a DOM fragment: no HTML string is ever
 *    assigned to the page.
 *  - Failure → the source stays visible with "no se pudo dibujar el diagrama".
 *  - Colors come from the theme tokens; diagrams are redrawn when
 *    `data-theme` changes.
 */

type MermaidModule = typeof import('mermaid');
type MermaidApi = MermaidModule['default'];
type MermaidConfig = Parameters<MermaidApi['initialize']>[0];
type PurifyFactory = typeof import('dompurify')['default'];

/** Config keys a `%%{init}%%` directive may never override. */
export const MERMAID_SECURE_KEYS = [
  'secure',
  'securityLevel',
  'startOnLoad',
  'maxTextSize',
  'maxEdges',
  'suppressErrorRendering',
  'htmlLabels',
  'flowchart',
  'theme',
  'themeVariables',
  'themeCSS',
  'fontFamily',
  'altFontFamily',
  'dompurifyConfig',
  'darkMode',
] as const;

export const MERMAID_FALLBACK_LABEL = 'no se pudo dibujar el diagrama';

function token(name: string, fallback: string): string {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  } catch {
    return fallback;
  }
}

/** mermaid config: strict, no HTML labels, colors from the current theme tokens. */
export function mermaidConfig(): MermaidConfig {
  const fg = token('--fg', '#e8eaed');
  const surface = token('--surface', '#16191f');
  const border = token('--border-strong', '#3a3f47');
  return {
    startOnLoad: false,
    securityLevel: 'strict',
    htmlLabels: false,
    flowchart: { htmlLabels: false },
    suppressErrorRendering: true,
    // mermaid 12 defaults to "elk": that lazy chunk is ~1.5 MB. dagre (~small) is
    // enough for flowcharts; a note can still opt into elk with its own init.
    layout: 'dagre',
    maxTextSize: 20000,
    secure: [...MERMAID_SECURE_KEYS],
    theme: 'base',
    darkMode: document.documentElement.getAttribute('data-theme') !== 'light',
    fontFamily: "'Instrument Sans', system-ui, sans-serif",
    themeVariables: {
      background: surface,
      primaryColor: token('--accent-soft', '#2a2118'),
      primaryTextColor: fg,
      primaryBorderColor: token('--accent', '#ff7600'),
      secondaryColor: token('--bg-sunken', '#101216'),
      tertiaryColor: surface,
      lineColor: token('--fg-muted', '#a0a8b3'),
      textColor: fg,
      mainBkg: surface,
      nodeBorder: border,
      clusterBkg: token('--bg-sunken', '#101216'),
      clusterBorder: border,
      edgeLabelBackground: surface,
      fontFamily: "'Instrument Sans', system-ui, sans-serif",
    },
  } as MermaidConfig;
}

let purifier: ReturnType<PurifyFactory> | null = null;

async function getPurifier(): Promise<ReturnType<PurifyFactory>> {
  if (purifier) return purifier;
  const mod = await import('dompurify');
  // A private instance: our hooks never leak into the copy mermaid uses itself.
  const instance = mod.default(window);
  instance.addHook('uponSanitizeAttribute', (_node, data) => {
    const name = data.attrName.toLowerCase();
    if (name.startsWith('on')) data.keepAttr = false;
    if ((name === 'href' || name === 'xlink:href') && !data.attrValue.trim().startsWith('#')) {
      data.keepAttr = false;
    }
  });
  purifier = instance;
  return instance;
}

/** Sanitize mermaid's SVG into a DOM fragment (SVG profile, no foreignObject/script/on*). */
export async function purifyMermaidSvg(svg: string): Promise<DocumentFragment> {
  const purify = await getPurifier();
  const fragment = purify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['foreignObject', 'script', 'a', 'image', 'iframe'],
    RETURN_DOM_FRAGMENT: true,
  });
  return fragment ?? document.createDocumentFragment();
}

let mermaidPromise: Promise<MermaidApi> | null = null;

function loadMermaid(): Promise<MermaidApi> {
  mermaidPromise ??= import('mermaid').then((m) => m.default);
  return mermaidPromise;
}

let renderSeq = 0;

interface Block {
  source: string;
  pre: HTMLElement;
  fig: HTMLElement;
  canvas: HTMLElement;
}

function buildFigure(pre: HTMLElement, source: string): Block {
  const fig = document.createElement('figure');
  fig.className = 'mermaid-fig';
  const bar = document.createElement('div');
  bar.className = 'bar';
  const label = document.createElement('span');
  label.className = 'grow';
  label.textContent = `mermaid · ${source.trim().split(/\s+/)[0] ?? ''}`;
  bar.append(label);
  const canvas = document.createElement('div');
  canvas.className = 'mermaid-canvas';
  canvas.setAttribute('aria-busy', 'true');
  fig.append(bar, canvas);
  pre.before(fig);
  pre.hidden = true;
  return { source, pre, fig, canvas };
}

function showFallback(block: Block): void {
  block.fig.remove();
  block.pre.hidden = false;
  if (!block.pre.previousElementSibling?.classList.contains('mermaid-error')) {
    const msg = document.createElement('p');
    msg.className = 'mermaid-error';
    msg.setAttribute('role', 'note');
    msg.textContent = MERMAID_FALLBACK_LABEL;
    block.pre.before(msg);
  }
}

async function drawAll(blocks: Block[], isCancelled: () => boolean): Promise<void> {
  let mermaid: MermaidApi;
  try {
    mermaid = await loadMermaid();
    mermaid.initialize(mermaidConfig());
  } catch {
    if (!isCancelled()) for (const b of blocks) showFallback(b);
    return;
  }
  for (const block of blocks) {
    if (isCancelled()) return;
    const id = `mmd-${++renderSeq}`;
    try {
      const { svg } = await mermaid.render(id, block.source);
      const fragment = await purifyMermaidSvg(svg);
      if (isCancelled()) return;
      if (!fragment.querySelector('svg')) throw new Error('empty diagram');
      // The audited sink: a sanitized DOM fragment, never an HTML string.
      block.canvas.replaceChildren(fragment);
      block.canvas.removeAttribute('aria-busy');
    } catch {
      document.getElementById(`d${id}`)?.remove();
      document.getElementById(id)?.remove();
      if (!isCancelled()) showFallback(block);
    }
  }
}

/**
 * Turn every `pre.mermaid-src` under `root` into a diagram. Returns a cleanup
 * that stops pending renders and the theme observer. No-op (and no import)
 * when the note has no diagrams.
 */
export function enhanceMermaid(root: HTMLElement): () => void {
  const pres = [...root.querySelectorAll<HTMLElement>('pre.mermaid-src')];
  if (pres.length === 0) return () => {};

  let cancelled = false;
  const isCancelled = () => cancelled;
  const blocks = pres.map((pre) => buildFigure(pre, pre.querySelector('code')?.textContent ?? ''));
  void drawAll(blocks, isCancelled);

  let observer: MutationObserver | null = null;
  try {
    observer = new MutationObserver(() => {
      const live = blocks.filter((b) => b.fig.isConnected);
      if (live.length > 0) void drawAll(live, isCancelled);
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
  } catch {
    observer = null;
  }

  return () => {
    cancelled = true;
    observer?.disconnect();
    // Restore the source blocks so a re-run (StrictMode, new html) starts clean.
    for (const b of blocks) {
      b.fig.remove();
      if (b.pre.previousElementSibling?.classList.contains('mermaid-error')) {
        b.pre.previousElementSibling.remove();
      }
      b.pre.hidden = false;
    }
  };
}
