/** "En esta nota" — table of contents of the note (PARCHE-016).
 *
 *  Entries come from the server (`toc`: h2–h4 with ids `h-<slug>`). The section
 *  currently on screen is highlighted (scroll-spy). Rendered twice by the page:
 *  in the right column on wide screens and as a collapsible block on mobile.
 */

import { useEffect, useState } from 'react';
import type { NoteTocEntry } from '../api.ts';

/** Offset under the sticky top bar where a heading counts as "current". */
const SPY_OFFSET = 120;

export function useActiveHeading(toc: NoteTocEntry[]): string | null {
  const [active, setActive] = useState<string | null>(toc[0]?.id ?? null);

  useEffect(() => {
    if (toc.length === 0) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      let current: string | null = toc[0]?.id ?? null;
      for (const entry of toc) {
        const el = document.getElementById(entry.id);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= SPY_OFFSET) current = entry.id;
        else break;
      }
      setActive(current);
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [toc]);

  return active;
}

interface TocLinksProps {
  toc: NoteTocEntry[];
  active: string | null;
}

function TocLinks({ toc, active }: TocLinksProps) {
  return (
    <div className="toc">
      {toc.map((entry) => (
        <a
          key={entry.id}
          href={`#${entry.id}`}
          className={[
            entry.level > 2 ? `l${entry.level}` : '',
            entry.id === active ? 'is-active' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          aria-current={entry.id === active ? 'true' : undefined}
        >
          {entry.text}
        </a>
      ))}
    </div>
  );
}

/** Right column (wide screens). Nothing when the note has no headings. */
export function NoteToc({ toc, active }: TocLinksProps) {
  if (toc.length === 0) return null;
  return (
    <nav aria-label="En esta nota" className="note-toc-side">
      <span className="eyebrow">En esta nota</span>
      <TocLinks toc={toc} active={active} />
    </nav>
  );
}

/** Mobile: collapsible, above the article. */
export function NoteTocMobile({ toc, active }: TocLinksProps) {
  if (toc.length === 0) return null;
  return (
    <details className="note-toc-mobile">
      <summary>
        En esta nota <span className="count">{toc.length}</span>
      </summary>
      <nav aria-label="En esta nota">
        <TocLinks toc={toc} active={active} />
      </nav>
    </details>
  );
}
