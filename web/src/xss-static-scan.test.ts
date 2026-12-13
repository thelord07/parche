/**
 * O1: Static XSS guardrail
 *
 * Ensures that `dangerouslySetInnerHTML` appears ONLY in `note-article.tsx`.
 * Any other component using it bypasses the SanitizedHtml branded-type gate
 * and must be blocked by this test.
 *
 * Also checks that api.ts is the ONLY source of SanitizedHtml (i.e. it's not
 * cast or forged elsewhere in web/src).
 *
 * PARCHE-016: the guardrail now covers every way of turning a string into DOM
 * (innerHTML/outerHTML assignment, insertAdjacentHTML, document.write,
 * createContextualFragment, DOMParser, DOMPurify) and allows exactly TWO named
 * sinks: note-article.tsx (server-sanitized note HTML) and mermaid-figure.tsx
 * (mermaid SVG through DOMPurify). A third file fails.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const WEB_SRC = join(__dirname);

function walkTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...walkTsxFiles(full));
    } else if (entry.endsWith('.tsx') || entry.endsWith('.ts')) {
      results.push(full);
    }
  }
  return results;
}

function readFile(p: string): string {
  return readFileSync(p, 'utf8');
}

// Pure helper — extracted so it can be unit-tested in isolation
function isDangerouslySetInnerHtmlAllowed(relPath: string): boolean {
  return relPath === 'components/note-article.tsx';
}

/** PARCHE-016 — the only files allowed to contain an HTML sink, by exact relative path. */
const HTML_SINK_FILES = ['components/note-article.tsx', 'components/mermaid-figure.tsx'] as const;

const HTML_SINK_RE =
  /dangerouslySetInnerHTML|\.(?:inner|outer)HTML\s*\+?=|insertAdjacentHTML|setHTMLUnsafe|parseHTMLUnsafe|\.setHTML\s*\(|\bsrcdoc\b|document\.write(?:ln)?\s*\(|createContextualFragment|parseFromString|DOMPurify|['"]dompurify['"]/;

interface SourceFile {
  rel: string;
  content: string;
}

/** Files (non-test) that contain an HTML sink but are not one of the named exceptions. */
function findHtmlSinkViolations(sources: SourceFile[]): string[] {
  return sources
    .filter((f) => !f.rel.includes('.test.'))
    .filter((f) => HTML_SINK_RE.test(f.content))
    .filter((f) => !(HTML_SINK_FILES as readonly string[]).includes(f.rel))
    .map((f) => f.rel);
}

function webSources(): SourceFile[] {
  return walkTsxFiles(WEB_SRC).map((file) => ({
    rel: relative(WEB_SRC, file),
    content: readFile(file),
  }));
}

describe('PARCHE-016: exactly two named HTML sinks', () => {
  it('no HTML sink outside note-article.tsx and mermaid-figure.tsx', () => {
    expect(findHtmlSinkViolations(webSources())).toEqual([]);
  });

  it('both named sinks exist and are the only files with a sink', () => {
    const withSink = webSources()
      .filter((f) => !f.rel.includes('.test.') && HTML_SINK_RE.test(f.content))
      .map((f) => f.rel)
      .sort();
    expect(withSink).toEqual([...HTML_SINK_FILES].sort());
  });

  it('a third sink fails (any of the patterns, same basename elsewhere too)', () => {
    const third: SourceFile[] = [
      { rel: 'components/note-article.tsx', content: 'dangerouslySetInnerHTML' },
      { rel: 'components/mermaid-figure.tsx', content: "import('dompurify')" },
      { rel: 'components/evil.tsx', content: 'el.innerHTML = s' },
      { rel: 'pages/x.tsx', content: 'el.insertAdjacentHTML("beforeend", s)' },
      { rel: 'lib/y.ts', content: 'new DOMParser().parseFromString(s, "text/html")' },
      { rel: 'lib/z.ts', content: 'range.createContextualFragment(s)' },
      { rel: 'pages/mermaid-figure.tsx', content: 'DOMPurify.sanitize(s)' },
      { rel: 'lib/w.ts', content: 'el.outerHTML += s' },
      { rel: 'lib/v.ts', content: 'el.setHTMLUnsafe(s)' },
      { rel: 'lib/u.tsx', content: '<iframe srcdoc={s} />' },
      { rel: 'components/fine.tsx', content: 'el.textContent = s' },
    ];
    expect(findHtmlSinkViolations(third)).toEqual([
      'components/evil.tsx',
      'pages/x.tsx',
      'lib/y.ts',
      'lib/z.ts',
      'pages/mermaid-figure.tsx',
      'lib/w.ts',
      'lib/v.ts',
      'lib/u.tsx',
    ]);
  });
});

describe('O1: dangerouslySetInnerHTML guardrail', () => {
  it('isDangerouslySetInnerHtmlAllowed: allows only the exact relative path', () => {
    // Correct file
    expect(isDangerouslySetInnerHtmlAllowed('components/note-article.tsx')).toBe(true);
    // Same basename in a different directory must be rejected
    expect(isDangerouslySetInnerHtmlAllowed('pages/note-article.tsx')).toBe(false);
    expect(isDangerouslySetInnerHtmlAllowed('note-article.tsx')).toBe(false);
    expect(isDangerouslySetInnerHtmlAllowed('other/components/note-article.tsx')).toBe(false);
  });

  it('dangerouslySetInnerHTML appears ONLY in note-article.tsx (or nowhere if not yet created)', () => {
    const files = walkTsxFiles(WEB_SRC);
    const violations: string[] = [];

    for (const file of files) {
      const rel = relative(WEB_SRC, file);
      // Skip test files
      if (rel.includes('.test.')) continue;
      const content = readFile(file);
      if (content.includes('dangerouslySetInnerHTML')) {
        // Only components/note-article.tsx is allowed — checked by relative path,
        // not basename, so a same-named file in a different directory is also caught.
        if (rel !== 'components/note-article.tsx') {
          violations.push(rel);
        }
      }
    }

    expect(
      violations,
      `dangerouslySetInnerHTML found outside note-article.tsx: ${violations.join(', ')}`,
    ).toEqual([]);
  });

  it('SanitizedHtml type is not cast/forged outside api.ts', () => {
    const files = walkTsxFiles(WEB_SRC);
    const violations: string[] = [];

    for (const file of files) {
      const rel = relative(WEB_SRC, file);
      // Skip test files and api.ts itself
      if (rel.includes('.test.') || rel === 'api.ts') continue;
      const content = readFile(file);
      // Look for `as SanitizedHtml` casts outside of api.ts
      if (/as SanitizedHtml\b/.test(content)) {
        violations.push(rel);
      }
    }

    expect(violations, `SanitizedHtml forged outside api.ts: ${violations.join(', ')}`).toEqual([]);
  });
});
