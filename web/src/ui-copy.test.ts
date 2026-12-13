/**
 * PARCHE-015 — regla de oro: la interfaz no promete nada que no existe.
 * Recorre el código fuente del front (sin tests) y falla si aparece alguna
 * cadena del canvas que se dejó fuera a propósito, o un token CSS viejo
 * (renombrados sin alias).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const WEB_SRC = __dirname;
const WEB_ROOT = join(__dirname, '..');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(tsx?|css)$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

const SOURCES = [
  ...walk(WEB_SRC),
  join(WEB_ROOT, 'index.html'),
  join(WEB_ROOT, 'public', 'theme-init.js'),
].map((p) => ({ rel: relative(WEB_ROOT, p), text: readFileSync(p, 'utf8') }));

const FORBIDDEN_COPY = [
  '⌘K',
  'Salud del vault',
  'huérfanas',
  'Sincronizado hace',
  'Ocultas a quien no es admin',
  'temas propuestos',
  'by chamba',
];

// Tokens de antes de PARCHE-015. Se buscan como `var(--x)` o `--x:` exactos para
// no confundir `--muted` con `--fg-muted`.
const OLD_TOKENS = ['muted', 'text', 'bg2', 'card', 'warn-text', 'ok-text', 'accent-link-hover'];

describe('PARCHE-015 — la UI no promete lo que no existe', () => {
  it('recorre las fuentes del front', () => {
    expect(SOURCES.length).toBeGreaterThan(20);
  });

  for (const phrase of FORBIDDEN_COPY) {
    it(`no aparece "${phrase}"`, () => {
      const hits = SOURCES.filter((s) => s.text.toLowerCase().includes(phrase.toLowerCase())).map(
        (s) => s.rel,
      );
      expect(hits).toEqual([]);
    });
  }

  it('no queda el avatar de agente ">_"', () => {
    const hits = SOURCES.filter((s) => /['">]>_<?/.test(s.text) || s.text.includes('&gt;_')).map(
      (s) => s.rel,
    );
    expect(hits).toEqual([]);
  });

  it('no quedan tokens CSS viejos (sin alias)', () => {
    const hits: string[] = [];
    for (const s of SOURCES) {
      for (const t of OLD_TOKENS) {
        const re = new RegExp(`(var\\(--${t}\\)|(^|[^-\\w])--${t}\\s*:)`, 'm');
        if (re.test(s.text)) hits.push(`${s.rel}: --${t}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('el naranja de marca es #FF7600 (no queda #FB7908)', () => {
    const hits = SOURCES.filter((s) => /#fb7908/i.test(s.text)).map((s) => s.rel);
    expect(hits).toEqual([]);
  });
});
