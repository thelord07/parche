/**
 * PARCHE-016 — mermaid-figure.tsx (second audited sink). Uses the REAL mermaid
 * and DOMPurify under jsdom (SVG layout stubbed): hostile diagrams must end up
 * without script, on* handlers or foreignObject, and a `%%{init}%%` directive
 * cannot loosen the security config.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  enhanceMermaid,
  MERMAID_FALLBACK_LABEL,
  MERMAID_SECURE_KEYS,
  mermaidConfig,
  purifyMermaidSvg,
} from './mermaid-figure.tsx';

beforeAll(() => {
  // jsdom has no SVG layout engine.
  const proto = SVGElement.prototype as unknown as Record<string, unknown>;
  proto.getBBox = () => ({ x: 0, y: 0, width: 40, height: 16 });
  proto.getComputedTextLength = () => 40;
});

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

function expectInertSvg(root: ParentNode) {
  expect(
    root.querySelectorAll('script, foreignObject, foreignobject, iframe, img, image, a'),
  ).toHaveLength(0);
  for (const el of root.querySelectorAll('*')) {
    for (const attr of el.attributes) {
      expect(attr.name, `${el.tagName} ${attr.name}`).not.toMatch(/^on/i);
      if (/(^|:)href$/i.test(attr.name)) expect(attr.value.startsWith('#')).toBe(true);
    }
  }
}

function articleWith(...sources: string[]): HTMLElement {
  const article = document.createElement('article');
  for (const src of sources) {
    const pre = document.createElement('pre');
    pre.className = 'mermaid-src';
    const code = document.createElement('code');
    code.textContent = src;
    pre.append(code);
    article.append(pre);
  }
  document.body.append(article);
  return article;
}

describe('mermaid config', () => {
  it('is strict, without HTML labels, and locks those keys against %%{init}%%', () => {
    const cfg = mermaidConfig() as Record<string, unknown>;
    expect(cfg.securityLevel).toBe('strict');
    expect(cfg.htmlLabels).toBe(false);
    expect(cfg.startOnLoad).toBe(false);
    expect(cfg.flowchart).toEqual({ htmlLabels: false });
    for (const key of ['securityLevel', 'htmlLabels', 'flowchart', 'themeCSS', 'secure']) {
      expect(cfg.secure).toContain(key);
      expect(MERMAID_SECURE_KEYS).toContain(key);
    }
  });
});

describe('purifyMermaidSvg (DOMPurify, SVG profile)', () => {
  it('removes script, foreignObject, links, images and on* handlers', async () => {
    const hostile = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">
      <script>alert(1)</script>
      <foreignObject width="10" height="10"><div xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(1)"></div></foreignObject>
      <g onclick="alert(1)" onmouseover="alert(1)">
        <a href="javascript:alert(1)"><text>link</text></a>
        <image href="https://evil.example/x.png" width="1" height="1"/>
        <use href="https://evil.example/s.svg#x"/>
        <use href="#ok"/>
        <rect width="10" height="10" style="fill: red"/>
      </g>
    </svg>`;
    const frag = await purifyMermaidSvg(hostile);
    expectInertSvg(frag);
    expect(frag.querySelector('svg')).not.toBeNull();
    expect(frag.querySelector('rect')).not.toBeNull();
    expect(frag.textContent).toContain('link');
    // `use` may be dropped entirely; whatever remains never points outside the SVG.
    for (const u of frag.querySelectorAll('use')) {
      const href = u.getAttribute('href') ?? u.getAttribute('xlink:href');
      if (href !== null) expect(href.startsWith('#')).toBe(true);
    }
  });
});

describe('enhanceMermaid (real mermaid)', () => {
  it('draws a hostile diagram as an inert SVG and %%{init}%% cannot loosen security', async () => {
    const src = [
      '%%{init: {"securityLevel":"loose","htmlLabels":true,"flowchart":{"htmlLabels":true},"themeCSS":".x{}"}}%%',
      'graph TD',
      '  A["<img src=x onerror=alert(1)>"] --> B["<script>alert(1)</script>"]',
      '  click A call alert()',
      '  click B href "javascript:alert(1)"',
    ].join('\n');
    const article = articleWith(src);
    const stop = enhanceMermaid(article);
    await vi.waitFor(() => expect(article.querySelector('.mermaid-canvas svg')).not.toBeNull(), {
      timeout: 15000,
    });
    const fig = article.querySelector('.mermaid-fig');
    expect(fig).not.toBeNull();
    expectInertSvg(fig as Element);
    expect(article.querySelector<HTMLElement>('pre.mermaid-src')?.hidden).toBe(true);
    const mermaid = (await import('mermaid')).default as unknown as {
      mermaidAPI: { getConfig: () => Record<string, unknown> };
    };
    expect(mermaid.mermaidAPI.getConfig().securityLevel).toBe('strict');
    stop();
    // cleanup restores the source block
    expect(article.querySelector('.mermaid-fig')).toBeNull();
    expect(article.querySelector<HTMLElement>('pre.mermaid-src')?.hidden).toBe(false);
  }, 20000);

  for (const [name, header] of [
    [
      '%%{init}%%',
      '%%{init: {"securityLevel":"loose","htmlLabels":true,"flowchart":{"htmlLabels":true}}}%%',
    ],
    [
      'YAML frontmatter',
      '---\nconfig:\n  securityLevel: loose\n  htmlLabels: true\n  flowchart:\n    htmlLabels: true\n---',
    ],
  ] as const) {
    it(`the RAW mermaid SVG (before DOMPurify) stays strict with ${name}`, async () => {
      const mermaid = (await import('mermaid')).default;
      const raw: string[] = [];
      const original = mermaid.render.bind(mermaid);
      const spy = vi.spyOn(mermaid, 'render').mockImplementation(async (...args) => {
        const out = await original(...args);
        raw.push(out.svg);
        return out;
      });
      const src = `${header}\ngraph TD\n  A["<b>neg</b> <img src=x onerror=alert(1)>"] --> B\n  click A call alert()\n  click B href "javascript:alert(1)"`;
      const article = articleWith(src);
      const stop = enhanceMermaid(article);
      await vi.waitFor(() => expect(raw).toHaveLength(1), { timeout: 15000 });
      const svg = raw[0] ?? '';
      expect(svg).toContain('<svg');
      expect(svg).not.toMatch(/foreignObject/i);
      expect(svg).not.toMatch(/onerror|onclick|javascript:/i);
      expect(svg).not.toMatch(/<img/i);
      stop();
      spy.mockRestore();
    }, 20000);
  }

  it('uses the dagre layout by default (not the 1.5 MB elk chunk)', () => {
    expect(mermaidConfig().layout).toBe('dagre');
  });

  it('on failure keeps the source visible with the fallback label', async () => {
    const article = articleWith('esto no es un diagrama {{{');
    const stop = enhanceMermaid(article);
    await vi.waitFor(
      () =>
        expect(article.querySelector('.mermaid-error')?.textContent).toBe(MERMAID_FALLBACK_LABEL),
      { timeout: 15000 },
    );
    expect(article.querySelector('.mermaid-fig')).toBeNull();
    const pre = article.querySelector<HTMLElement>('pre.mermaid-src');
    expect(pre?.hidden).toBe(false);
    expect(pre?.textContent).toBe('esto no es un diagrama {{{');
    stop();
  }, 20000);

  it('redraws when the theme changes', async () => {
    const mermaid = (await import('mermaid')).default;
    const spy = vi.spyOn(mermaid, 'render');
    const article = articleWith('graph LR\n  A --> B');
    const stop = enhanceMermaid(article);
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1), { timeout: 15000 });
    document.documentElement.setAttribute('data-theme', 'light');
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(2), { timeout: 15000 });
    stop();
    spy.mockRestore();
  }, 20000);

  it('does nothing for a note without diagrams', () => {
    const article = document.createElement('article');
    article.innerHTML = '<pre><code>x</code></pre>';
    const stop = enhanceMermaid(article);
    expect(article.querySelector('.mermaid-fig')).toBeNull();
    stop();
  });
});
