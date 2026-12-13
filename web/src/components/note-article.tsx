/** Renders server-sanitized note HTML.
 *
 *  O1 CONTRACT:
 *  - `dangerouslySetInnerHTML` is used ONLY here (xss-static-scan.test.ts enforces this).
 *  - The `html` prop MUST be of the branded type `SanitizedHtml`; only `api.getNote` produces it.
 *  - Wikilinks (.wl) with same-origin href are intercepted and navigated via react-router.
 *  - PARCHE-016: code blocks get a "Copiar" button (plain text via textContent),
 *    `pre.mermaid-src` blocks are drawn by mermaid-figure.tsx (lazy chunk, the
 *    second audited sink) and wikilinks get a preview card.
 */

import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import type { SanitizedHtml } from '../api.ts';
import { enhanceMermaid } from './mermaid-figure.tsx';
import { WikilinkHovercard } from './wikilink-hovercard.tsx';

interface NoteArticleProps {
  html: SanitizedHtml;
  /** Group slug, for wikilink previews. */
  slug: string;
}

/** Adds a "Copiar" button to every server-rendered code block. DOM only: no HTML strings. */
function addCopyButtons(root: HTMLElement): () => void {
  const added: HTMLElement[] = [];
  for (const fig of root.querySelectorAll<HTMLElement>('.code-fig')) {
    const code = fig.querySelector('pre code');
    if (!code) continue;
    let head = fig.querySelector<HTMLElement>('.code-head');
    if (!head) {
      head = document.createElement('div');
      head.className = 'code-head';
      fig.prepend(head);
      added.push(head);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-ghost btn-sm code-copy';
    btn.textContent = 'Copiar';
    btn.addEventListener('click', () => {
      const text = code.textContent ?? '';
      const done = (label: string) => {
        btn.textContent = label;
        window.setTimeout(() => {
          btn.textContent = 'Copiar';
        }, 1500);
      };
      if (!navigator.clipboard) {
        done('No se pudo copiar');
        return;
      }
      navigator.clipboard.writeText(text).then(
        () => done('Copiado'),
        () => done('No se pudo copiar'),
      );
    });
    head.append(btn);
    added.push(btn);
  }
  return () => {
    for (const el of added) el.remove();
  };
}

export function NoteArticle({ html, slug }: NoteArticleProps) {
  const articleRef = useRef<HTMLElement>(null);
  const navigate = useNavigate();

  // Intercept same-origin wikilinks for SPA navigation.
  // `html` in deps ensures the handler is re-attached when content changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: html triggers re-attach after dangerouslySetInnerHTML update
  useEffect(() => {
    const el = articleRef.current;
    if (!el) return;

    const handler = (e: MouseEvent) => {
      const target = (e.target as HTMLElement).closest('a');
      if (!target) return;
      try {
        const url = new URL(target.href, window.location.href);
        if (url.origin === window.location.origin) {
          e.preventDefault();
          navigate(url.pathname + url.search + url.hash);
        }
      } catch {
        // malformed href — let browser handle it
      }
    };

    el.addEventListener('click', handler);
    return () => el.removeEventListener('click', handler);
  }, [navigate, html]);

  // Code copy buttons + mermaid diagrams, re-run whenever the HTML changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: html triggers re-run after dangerouslySetInnerHTML update
  useEffect(() => {
    const el = articleRef.current;
    if (!el) return;
    const removeCopy = addCopyButtons(el);
    const stopMermaid = enhanceMermaid(el);
    return () => {
      stopMermaid();
      removeCopy();
    };
  }, [html]);

  return (
    <>
      <article
        ref={articleRef}
        className="note-article"
        // biome-ignore lint/security/noDangerouslySetInnerHtml: intentional — html is SanitizedHtml produced only by api.getNote (server-side sanitize-html, O1)
        dangerouslySetInnerHTML={{ __html: html }}
        style={{
          fontSize: 16,
          lineHeight: 1.65,
          color: 'var(--fg)',
        }}
      />
      <WikilinkHovercard slug={slug} rootRef={articleRef} contentKey={html} />
    </>
  );
}
