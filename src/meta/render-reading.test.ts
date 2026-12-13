/**
 * PARCHE-016 — lectura de notas: callouts, código, mermaid, tareas, notas al
 * pie, índice (TOC), embeds y enlaces salientes. Matriz XSS (punto 1 del
 * ticket): cada construcción nueva se prueba con contenido hostil y el HTML
 * resultante se parsea con jsdom para comprobar que no queda nada ejecutable.
 */
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import {
  CALLOUT_TYPES,
  collectNoteEmbeds,
  EMBED_MAX_NOTES,
  FOOTNOTES_MAX_REFS,
  HIGHLIGHT_MAX_BLOCK_BYTES,
  OUTLINKS_MAX,
  renderNoteFull,
  sanitizeNoteHtml,
  TOC_MAX_ENTRIES,
} from './render.js';

const slug = 'grp';
const none = new Set<string>();

const ALLOWED_ID = [/^h-[a-z0-9]+(?:-[a-z0-9]+)*$/];

function parse(html: string): Document {
  return new JSDOM(`<!DOCTYPE html><html><body>${html}</body></html>`).window.document;
}

/** Nothing executable, nothing styled, ids/hrefs/data-callout only from the renderer's vocabulary. */
function expectInert(html: string): Document {
  const doc = parse(html);
  expect(
    doc.querySelectorAll('script, iframe, object, embed, style, foreignObject, input, form, svg'),
  ).toHaveLength(0);
  for (const el of doc.body.querySelectorAll('*')) {
    for (const attr of el.attributes) {
      expect(attr.name, `${el.tagName} ${attr.name}`).not.toMatch(/^on/i);
      expect(attr.name).not.toBe('style');
      expect(attr.name).not.toBe('srcdoc');
    }
    const id = el.getAttribute('id');
    if (id !== null)
      expect(
        ALLOWED_ID.some((re) => re.test(id)),
        id,
      ).toBe(true);
    const dc = el.getAttribute('data-callout');
    if (dc !== null) expect(CALLOUT_TYPES as readonly string[]).toContain(dc);
  }
  for (const a of doc.querySelectorAll('a')) {
    const href = a.getAttribute('href') ?? '';
    expect(href).not.toMatch(/^\s*(javascript|vbscript|data):/i);
  }
  return doc;
}

const HOSTILE = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '[x](javascript:alert(1))',
  '<a href="javascript:alert(1)">a</a>',
  '<svg onload=alert(1)>',
];

describe('PARCHE-016 callouts', () => {
  it('renders the four types and maps aliases; unknown → note', () => {
    const md = [
      '> [!note] N\n> a',
      '> [!tip] T\n> a',
      '> [!warning] W\n> a',
      '> [!danger] D\n> a',
      '> [!info] I\n> a',
      '> [!important] Im\n> a',
      '> [!caution] C\n> a',
      '> [!error] E\n> a',
      '> [!whatever] X\n> a',
    ].join('\n\n');
    const doc = expectInert(renderNoteFull(md, slug, none).html);
    const types = [...doc.querySelectorAll('.callout')].map((e) => e.getAttribute('data-callout'));
    expect(types).toEqual([
      'note',
      'tip',
      'warning',
      'danger',
      'note',
      'tip',
      'warning',
      'danger',
      'note',
    ]);
    expect(doc.querySelector('.callout-title')?.textContent).toBe('N');
  });

  it('foldable callouts use details/summary (+ open, - closed)', () => {
    const doc = expectInert(
      renderNoteFull('> [!tip]+ Abierto\n> a\n\n> [!tip]- Cerrado\n> b', slug, none).html,
    );
    const details = doc.querySelectorAll('details.callout');
    expect(details).toHaveLength(2);
    expect(details[0]?.hasAttribute('open')).toBe(true);
    expect(details[1]?.hasAttribute('open')).toBe(false);
    expect(details[0]?.querySelector('summary.callout-title')?.textContent).toBe('Abierto');
  });

  it('empty title falls back to the type label', () => {
    const doc = parse(renderNoteFull('> [!danger]\n> cuidado', slug, none).html);
    expect(doc.querySelector('.callout-title')?.textContent).toBe('Peligro');
  });

  it('plain blockquotes are untouched', () => {
    const html = renderNoteFull('> solo una cita', slug, none).html;
    expect(html).toContain('<blockquote>');
    expect(html).not.toContain('callout');
  });

  for (const payload of HOSTILE) {
    it(`XSS in callout title and body is inert: ${payload}`, () => {
      const md = `> [!warning] ${payload}\n> ${payload}`;
      const doc = expectInert(renderNoteFull(md, slug, none).html);
      expect(doc.querySelector('.callout')).not.toBeNull();
    });
  }

  it('XSS in the callout type itself never reaches data-callout', () => {
    const md = '> [!"><script>alert(1)</script>] t\n> b';
    expectInert(renderNoteFull(md, slug, none).html);
  });

  it('sanitizer drops data-callout values outside the enum', () => {
    const html = sanitizeNoteHtml(
      '<div class="callout" data-callout="x onmouseover=alert(1)">a</div><div data-callout="tip">b</div>',
    );
    const doc = expectInert(html);
    const divs = doc.querySelectorAll('div');
    expect(divs[0]?.hasAttribute('data-callout')).toBe(false);
    expect(divs[1]?.getAttribute('data-callout')).toBe('tip');
  });
});

describe('PARCHE-016 code blocks', () => {
  it('highlights registered languages with hljs-* spans and shows lang + filename', () => {
    const md = '```ts migrations/0001_init.ts\nconst a: number = 1;\n```';
    const doc = expectInert(renderNoteFull(md, slug, none).html);
    expect(doc.querySelector('.code-head .code-lang')?.textContent).toBe('ts');
    expect(doc.querySelector('.code-head .code-file')?.textContent).toBe('migrations/0001_init.ts');
    const code = doc.querySelector('pre.code code');
    expect(code?.className).toBe('hljs language-typescript');
    expect(code?.querySelector('span.hljs-keyword')?.textContent).toBe('const');
    expect(code?.textContent).toBe('const a: number = 1;\n');
    expect(doc.querySelector('.code-gutter')?.getAttribute('aria-hidden')).toBe('true');
    expect(doc.querySelector('.code-gutter')?.textContent).toBe('1');
  });

  it('unknown or missing language: escaped plain text, no auto-detection', () => {
    for (const md of ['```\nconst a = 1;\n```', '```cobol\nconst a = 1;\n```']) {
      const doc = expectInert(renderNoteFull(md, slug, none).html);
      const code = doc.querySelector('pre.code code');
      expect(code?.querySelector('span')).toBeNull();
      expect(code?.hasAttribute('class')).toBe(false);
    }
  });

  it('HTML inside the fence filename is escaped', () => {
    const md = '```ts <img src=x onerror=alert(1)>.ts\nx\n```';
    const doc = expectInert(renderNoteFull(md, slug, none).html);
    expect(doc.querySelector('.code-file')?.textContent).toBe('<img src=x onerror=alert(1)>.ts');
    expect(doc.querySelector('.code-head img')).toBeNull();
  });

  it('HTML inside the code is escaped (html language too)', () => {
    const md = '```html\n<script>alert(1)</script>\n```';
    const doc = expectInert(renderNoteFull(md, slug, none).html);
    expect(doc.querySelector('code')?.textContent).toContain('<script>alert(1)</script>');
  });

  it('sanitizer keeps only hljs-* (and the renderer’s own) classes on span', () => {
    const html = sanitizeNoteHtml(
      '<span class="hljs-keyword evil-class wl">a</span><code class="language-evil hljs">b</code><pre class="mermaid-src x">c</pre>',
    );
    const doc = parse(html);
    expect(doc.querySelector('span')?.className).toBe('hljs-keyword wl');
    expect(doc.querySelector('code')?.className).toBe('hljs');
    expect(doc.querySelector('pre')?.className).toBe('mermaid-src');
  });

  it('mermaid fences become an escaped source block for the client', () => {
    const md =
      '```mermaid\ngraph TD\n  A["<img src=x onerror=alert(1)>"] --> B\n  click A call alert()\n```';
    const doc = expectInert(renderNoteFull(md, slug, none).html);
    const src = doc.querySelector('pre.mermaid-src code');
    expect(src?.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(src?.textContent).toContain('click A call alert()');
    expect(src?.children).toHaveLength(0);
  });
});

describe('PARCHE-016 tasks and footnotes', () => {
  it('task items are read-only checkbox spans, never <input>', () => {
    const doc = expectInert(renderNoteFull('- [ ] uno\n- [x] dos\n- normal', slug, none).html);
    const boxes = doc.querySelectorAll('span.task-box[role="checkbox"]');
    expect(boxes).toHaveLength(2);
    expect(boxes[0]?.getAttribute('aria-checked')).toBe('false');
    expect(boxes[1]?.getAttribute('aria-checked')).toBe('true');
    expect(boxes[0]?.getAttribute('aria-disabled')).toBe('true');
    expect(doc.querySelectorAll('li.task-item')).toHaveLength(2);
    expect(doc.querySelectorAll('input')).toHaveLength(0);
  });

  it('sanitizer drops role/aria values outside the allowed ones', () => {
    const doc = parse(
      sanitizeNoteHtml('<span role="button" aria-checked="mixed" aria-label="click me">x</span>'),
    );
    const span = doc.querySelector('span');
    expect(span?.hasAttribute('role')).toBe(false);
    expect(span?.hasAttribute('aria-checked')).toBe(false);
    expect(span?.hasAttribute('aria-label')).toBe(false);
  });

  it('footnotes use the fixed h- prefix for ids and fragments', () => {
    const md = 'Uno[^a] y otra vez[^a] y dos[^b].\n\n[^a]: primera\n[^b]: segunda';
    const doc = expectInert(renderNoteFull(md, slug, none).html);
    const ids = [...doc.querySelectorAll('[id]')].map((e) => e.id);
    expect(ids).toEqual(
      expect.arrayContaining(['h-fnref-1', 'h-fnref-1-1', 'h-fnref-2', 'h-fn-1', 'h-fn-2']),
    );
    for (const a of doc.querySelectorAll('a[href^="#"]')) {
      expect(a.getAttribute('href')).toMatch(/^#h-fn(ref)?-/);
    }
    expect(doc.querySelector('section.footnotes ol.footnotes-list')).not.toBeNull();
  });

  for (const payload of HOSTILE) {
    it(`XSS inside a footnote is inert: ${payload}`, () => {
      const md = `Texto[^1].\n\n[^1]: ${payload}`;
      expectInert(renderNoteFull(md, slug, none).html);
    });
  }

  it('XSS in the footnote label never reaches an id', () => {
    const md = 'Texto[^"><script>x</script>].\n\n[^"><script>x</script>]: nota';
    expectInert(renderNoteFull(md, slug, none).html);
  });

  it('sanitizer drops ids and fragments outside the renderer patterns', () => {
    const doc = parse(
      sanitizeNoteHtml(
        '<h2 id="root">a</h2><li id="h-fn-1">b</li><li id="app">c</li><a href="#app" id="x">d</a><a href="#h-intro">e</a>',
      ),
    );
    expect(doc.querySelector('h2')?.hasAttribute('id')).toBe(false);
    const lis = doc.querySelectorAll('li');
    expect(lis[0]?.id).toBe('h-fn-1');
    expect(lis[1]?.hasAttribute('id')).toBe(false);
    const links = doc.querySelectorAll('a');
    expect(links[0]?.getAttribute('href')).toBe('#');
    expect(links[0]?.hasAttribute('id')).toBe(false);
    expect(links[1]?.getAttribute('href')).toBe('#h-intro');
  });
});

describe('PARCHE-016 TOC (heading ids)', () => {
  it('h2–h4 get unique prefixed ids; repeated headings are deduplicated', () => {
    const md = '# Título\n## Intro\n### Detalle\n## Intro\n#### Más\n##### No\n## Intro 2';
    const r = renderNoteFull(md, slug, none);
    expect(r.toc).toEqual([
      { level: 2, text: 'Intro', id: 'h-intro' },
      { level: 3, text: 'Detalle', id: 'h-detalle' },
      { level: 2, text: 'Intro', id: 'h-intro-2' },
      { level: 4, text: 'Más', id: 'h-mas' },
      { level: 2, text: 'Intro 2', id: 'h-intro-2-2' },
    ]);
    const doc = expectInert(r.html);
    const ids = [...doc.querySelectorAll('[id]')].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(doc.querySelector('h1')?.hasAttribute('id')).toBe(false);
    expect(doc.querySelector('h5')?.hasAttribute('id')).toBe(false);
  });

  it('no headings → toc []', () => {
    expect(renderNoteFull('solo texto', slug, none).toc).toEqual([]);
  });

  it('a heading that looks like a footnote id is shifted out of the fn namespace', () => {
    const r = renderNoteFull('## fn 1\n## fnref 2', slug, none);
    expect(r.toc.map((t) => t.id)).toEqual(['h-s-fn-1', 'h-s-fnref-2']);
  });

  it('HTML in a heading never reaches its id or the TOC as markup', () => {
    const r = renderNoteFull('## <img src=x onerror=alert(1)> título', slug, none);
    expectInert(r.html);
    expect(r.toc[0]?.id).toMatch(/^h-[a-z0-9-]+$/);
  });
});

describe('PARCHE-016 embeds', () => {
  const paths = new Set(['a.md', 'notas/b.md', 'img/foto.png']);

  it('embeds the whole note in .embed-note with an “abrir ↗” link', () => {
    const embeds = new Map([['notas/b.md', '# B\n\nCuerpo de B']]);
    const doc = expectInert(
      renderNoteFull('![[b]]', slug, paths, { selfPath: 'a.md', embeds }).html,
    );
    const box = doc.querySelector('.embed-note');
    expect(box?.querySelector('.embed-body')?.textContent).toContain('Cuerpo de B');
    const open = box?.querySelector('a.embed-open');
    expect(open?.textContent).toBe('abrir ↗');
    expect(open?.getAttribute('href')).toBe('/g/grp/n/notas/b.md');
    // block level: never a box inside a paragraph
    expect(doc.querySelector('p .embed-note')).toBeNull();
  });

  it('![[nota#Sección]] embeds only that section, until the next heading of the same level', () => {
    const src = '# B\n## Uno\nuno\n### Sub\nsub\n## Dos\ndos';
    const embeds = new Map([['notas/b.md', src]]);
    const doc = parse(renderNoteFull('![[b#Uno]]', slug, paths, { embeds }).html);
    const body = doc.querySelector('.embed-body')?.textContent ?? '';
    expect(body).toContain('uno');
    expect(body).toContain('sub');
    expect(body).not.toContain('dos');
    expect(doc.querySelector('.embed-title')?.textContent).toBe('b › Uno');
  });

  it('missing section and missing target are dead links', () => {
    const embeds = new Map([['notas/b.md', '# B\n## Uno\nuno']]);
    const doc = parse(
      renderNoteFull('![[b#Nada]]\n\n![[no-existe]]', slug, paths, { embeds }).html,
    );
    expect(doc.querySelectorAll('.wl-dead')).toHaveLength(2);
  });

  it('embedded notes are sanitized by the same single pass', () => {
    const embeds = new Map([
      [
        'notas/b.md',
        `## S\n${HOSTILE.join('\n\n')}\n\n> [!"><b>x</b>] t\n\n\`\`\`ts <b>f</b>\nx\n\`\`\``,
      ],
    ]);
    const doc = expectInert(renderNoteFull('![[b]]', slug, paths, { embeds }).html);
    // no heading ids inside embeds (they would clash with the parent's TOC)
    expect(doc.querySelector('.embed-body h2')?.hasAttribute('id')).toBe(false);
  });

  it('recursive embed A→B→A is cut at depth 1 (rendered as a link)', () => {
    const embeds = new Map([['notas/b.md', 'B incrusta ![[a]]\n\n![[a]]']]);
    const r = renderNoteFull('A incrusta:\n\n![[b]]', slug, paths, { selfPath: 'a.md', embeds });
    const doc = expectInert(r.html);
    expect(doc.querySelectorAll('.embed-note')).toHaveLength(1);
    expect(doc.querySelector('.embed-body a.wl')?.getAttribute('href')).toBe('/g/grp/n/a.md');
  });

  it('a note embedding itself is cut to a link', () => {
    const doc = parse(renderNoteFull('![[a]]', slug, paths, { selfPath: 'a.md' }).html);
    expect(doc.querySelector('.embed-note')).toBeNull();
    expect(doc.querySelector('a.wl')?.getAttribute('href')).toBe('/g/grp/n/a.md');
  });

  it('long embeds are truncated with “… ver nota completa”', () => {
    const big = Array.from({ length: 2000 }, (_, i) => `línea ${i} ${'x'.repeat(20)}`).join('\n\n');
    const embeds = new Map([['notas/b.md', big]]);
    const html = renderNoteFull('![[b]]', slug, paths, { embeds }).html;
    expect(html).toContain('… ver nota completa');
    expect(html).not.toContain('línea 1999');
  });

  it('the same embed repeated many times renders at most EMBED_MAX_NOTES boxes', () => {
    const embeds = new Map([['notas/b.md', 'x'.repeat(10_000)]]);
    const md = Array.from({ length: 200 }, () => '![[b]]').join('\n\n');
    const doc = parse(renderNoteFull(md, slug, paths, { embeds }).html);
    expect(doc.querySelectorAll('.embed-note')).toHaveLength(EMBED_MAX_NOTES);
    expect(doc.querySelectorAll('a.wl').length).toBe(200 - EMBED_MAX_NOTES);
  });

  it('a note that was not loaded shows the box with the link only', () => {
    const doc = parse(renderNoteFull('![[b]]', slug, paths, { embeds: new Map() }).html);
    expect(doc.querySelector('.embed-note .embed-body')).toBeNull();
    expect(doc.querySelector('.embed-note .embed-more a')?.textContent).toBe('… ver nota completa');
  });

  it('footnotes inside an embed get their own id namespace', () => {
    const embeds = new Map([['notas/b.md', 'B[^1]\n\n[^1]: de B']]);
    const doc = expectInert(
      renderNoteFull('A[^1]\n\n![[b]]\n\n[^1]: de A', slug, paths, { embeds }).html,
    );
    const ids = [...doc.querySelectorAll('[id]')].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('h-fn-e1-1');
  });

  it('image embeds keep working', () => {
    const html = renderNoteFull('![[foto.png]]', slug, paths).html;
    expect(html).toContain('<img src="/api/web/g/grp/raw?path=img/foto.png"');
  });

  it('collectNoteEmbeds: notes only, unique, without self, capped', () => {
    const many = new Set(Array.from({ length: 20 }, (_, i) => `n${i}.md`));
    many.add('a.md');
    many.add('img/foto.png');
    const md = `![[a]] ![[foto.png]] ![[n0]] ![[n0#x]] ${Array.from({ length: 20 }, (_, i) => `![[n${i}]]`).join(' ')}`;
    const out = collectNoteEmbeds(md, many, 'a.md');
    expect(out[0]).toBe('n0.md');
    expect(out).not.toContain('a.md');
    expect(out).not.toContain('img/foto.png');
    expect(out).toHaveLength(EMBED_MAX_NOTES);
  });
});

describe('PARCHE-016 outgoing links', () => {
  it('lists wikilinks and note embeds once, marking the ones that do not exist', () => {
    const paths = new Set(['a.md', 'b.md', 'img/x.png']);
    const r = renderNoteFull('[[a]] [[a|alias]] [[b#S]] [[zz]] ![[x.png]]', slug, paths);
    expect(r.outlinks).toEqual([
      { target: 'a', path: 'a.md', exists: true },
      { target: 'b', path: 'b.md', exists: true },
      { target: 'zz', path: null, exists: false },
    ]);
  });

  it('[[nota#Sección]] links to the heading id', () => {
    const html = renderNoteFull('[[b#Mi Sección]]', slug, new Set(['b.md'])).html;
    expect(html).toContain('href="/g/grp/n/b.md#h-mi-seccion"');
  });
});

// Independent review of PARCHE-016: CPU and size guards. Budgets are generous
// (CI noise) but far below the quadratic times measured before the fix (8 s / 2.8 s).
describe('PARCHE-016 CPU and size guards', () => {
  it('20k repeated headings: linear dedup, unique ids, TOC capped', () => {
    const md = '## same\n'.repeat(20_000);
    const t0 = performance.now();
    const r = renderNoteFull(md, slug, none);
    expect(performance.now() - t0).toBeLessThan(2500);
    expect(r.toc).toHaveLength(TOC_MAX_ENTRIES);
    const ids = [...r.html.matchAll(/id="(h-[^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(20_000);
    expect(new Set(ids).size).toBe(20_000);
  });

  it('dedup still avoids collisions with natural suffixes', () => {
    const r = renderNoteFull('## Foo\n## Foo 2\n## Foo\n## Foo', slug, none);
    expect(r.toc.map((t) => t.id)).toEqual(['h-foo', 'h-foo-2', 'h-foo-3', 'h-foo-4']);
  });

  it('20k callouts render in linear time', () => {
    const md = '> [!note] t\n> b\n\n'.repeat(20_000);
    const t0 = performance.now();
    const html = renderNoteFull(md, slug, none).html;
    expect(performance.now() - t0).toBeLessThan(2500);
    expect(html.match(/class="callout"/g)).toHaveLength(20_000);
  });

  it('past FOOTNOTES_MAX_REFS the note renders without footnotes', () => {
    const n = FOOTNOTES_MAX_REFS + 1;
    const refs = Array.from({ length: n }, (_, i) => `x[^${i}]`).join(' ');
    const defs = Array.from({ length: n }, (_, i) => `[^${i}]: d${i}`).join('\n');
    const t0 = performance.now();
    const html = renderNoteFull(`${refs}\n\n${defs}`, slug, none).html;
    expect(performance.now() - t0).toBeLessThan(2500);
    expect(html).not.toContain('footnote-ref');
    expect(html).not.toContain('class="footnotes"');
    // without the plugin `[^n]: …` is a plain reference link — still sanitized
    expectInert(html);
  });

  it('huge code blocks are not highlighted', () => {
    const code = 'const a = 1;\n'.repeat(Math.ceil((HIGHLIGHT_MAX_BLOCK_BYTES + 1) / 13));
    const html = renderNoteFull(`\`\`\`ts\n${code}\`\`\``, slug, none).html;
    expect(html).not.toContain('hljs-');
    expect(html).toContain('class="code-fig"');
  });

  it('outlinks are capped', () => {
    const md = Array.from({ length: OUTLINKS_MAX + 50 }, (_, i) => `[[muerta-${i}]]`).join(' ');
    expect(renderNoteFull(md, slug, none).outlinks).toHaveLength(OUTLINKS_MAX);
  });

  it('[[nota#fn 1]] points at the shifted heading id, not a footnote', () => {
    const html = renderNoteFull('[[b#fn 1]]', slug, new Set(['b.md'])).html;
    expect(html).toContain('href="/g/grp/n/b.md#h-s-fn-1"');
  });

  it('collectNoteEmbeds ignores embeds shown inside code fences', () => {
    const paths = new Set(Array.from({ length: 10 }, (_, i) => `n${i}.md`));
    const fenced = Array.from({ length: 9 }, (_, i) => `![[n${i}]]`).join('\n');
    const md = `\`\`\`md\n${fenced}\n\`\`\`\n\n![[n9]]`;
    expect(collectNoteEmbeds(md, paths)).toEqual(['n9.md']);
  });

  it('sanitizer restricts target, rel and align values', () => {
    const doc = parse(
      sanitizeNoteHtml(
        '<a href="https://x.test" target="_top" rel="opener">a</a><a href="https://y.test" target="_blank" rel="noopener noreferrer nofollow">b</a><table><tr><td align="justify">c</td><td align="left">d</td></tr></table>',
      ),
    );
    const [a, b] = [...doc.querySelectorAll('a')];
    expect(a?.hasAttribute('target')).toBe(false);
    expect(a?.hasAttribute('rel')).toBe(false);
    expect(b?.getAttribute('target')).toBe('_blank');
    const tds = doc.querySelectorAll('td');
    expect(tds[0]?.hasAttribute('align')).toBe(false);
    expect(tds[1]?.getAttribute('align')).toBe('left');
  });
});
