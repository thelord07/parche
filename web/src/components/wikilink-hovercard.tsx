/** Wikilink preview card (PARCHE-016).
 *
 *  Hover (after a short delay) or keyboard focus on an `a.wl` inside the note
 *  shows a `.hovercard` with the target's title, type, date and summary, from
 *  `GET /api/web/g/:slug/preview` — never the body. Esc closes it. Not shown
 *  on touch-only devices. Previews are cached in memory for the page session,
 *  so each link costs at most one request.
 *
 *  Everything is rendered as React text: no HTML from the server reaches the DOM here.
 */

import { type RefObject, useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, type NotePreview } from '../api.ts';
import { timeAgo } from '../lib/time.ts';

export const HOVER_DELAY_MS = 350;

const cache = new Map<string, Promise<NotePreview | null>>();

/** Test hook: the cache lives for the page session. */
export function clearPreviewCache(): void {
  cache.clear();
}

function fetchPreview(slug: string, path: string): Promise<NotePreview | null> {
  const key = `${slug}\u0000${path}`;
  let p = cache.get(key);
  if (!p) {
    p = api.getNotePreview(slug, path).catch(() => null);
    cache.set(key, p);
  }
  return p;
}

/** `/g/<slug>/n/<path>` → decoded path, or null for anything else. */
export function previewPathFromHref(href: string, slug: string): string | null {
  try {
    const url = new URL(href, window.location.href);
    if (url.origin !== window.location.origin) return null;
    const prefix = `/g/${encodeURIComponent(slug)}/n/`;
    if (!url.pathname.startsWith(prefix)) return null;
    const rest = url.pathname.slice(prefix.length);
    return rest ? rest.split('/').map(decodeURIComponent).join('/') : null;
  } catch {
    return null;
  }
}

function canHover(): boolean {
  try {
    return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  } catch {
    return false;
  }
}

/** A Map, not an object: `constructor`/`toString` in frontmatter never reach the prototype. */
const TYPE_LABEL = new Map<string, string>(
  Object.entries({
    decision: 'Decisión',
    hub: 'Hub',
    task: 'Tarea',
    tarea: 'Tarea',
    session: 'Sesión',
    sesion: 'Sesión',
    plan: 'Plan',
    note: 'Nota',
    nota: 'Nota',
  }),
);

interface CardState {
  anchor: HTMLAnchorElement;
  path: string;
  preview: NotePreview | null | 'loading';
}

interface Props {
  slug: string;
  /** The article whose `a.wl` links get previews. */
  rootRef: RefObject<HTMLElement>;
  /** Changes when the article HTML changes, to re-bind. */
  contentKey: string;
}

export function WikilinkHovercard({ slug, rootRef, contentKey }: Props) {
  const [card, setCard] = useState<CardState | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const current = useRef<HTMLAnchorElement | null>(null);
  const tooltipId = useId();

  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    current.current?.removeAttribute('aria-describedby');
    current.current = null;
    setCard(null);
  }, []);

  const show = useCallback(
    (anchor: HTMLAnchorElement, delay: number) => {
      const path = previewPathFromHref(anchor.getAttribute('href') ?? '', slug);
      if (!path) return;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        current.current = anchor;
        setCard({ anchor, path, preview: 'loading' });
        void fetchPreview(slug, path).then((preview) => {
          if (current.current !== anchor) return;
          anchor.setAttribute('aria-describedby', tooltipId);
          setCard({ anchor, path, preview });
        });
      }, delay);
    },
    [slug, tooltipId],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: contentKey re-binds after the article HTML changes
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const linkOf = (t: EventTarget | null) =>
      t instanceof Element ? t.closest<HTMLAnchorElement>('a.wl') : null;

    const onOver = (e: MouseEvent) => {
      if (!canHover()) return;
      const a = linkOf(e.target);
      if (a && a !== current.current) show(a, HOVER_DELAY_MS);
    };
    const onOut = (e: MouseEvent) => {
      const a = linkOf(e.target);
      if (!a) return;
      if (e.relatedTarget instanceof Node && a.contains(e.relatedTarget)) return;
      hide();
    };
    const onFocusIn = (e: FocusEvent) => {
      const a = linkOf(e.target);
      if (!a) return;
      // Keyboard focus only: a tap on a touch screen also focuses the link.
      let keyboard = true;
      try {
        keyboard = a.matches(':focus-visible');
      } catch {
        keyboard = true;
      }
      if (keyboard) show(a, 0);
    };
    const onFocusOut = (e: FocusEvent) => {
      if (linkOf(e.target)) hide();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide();
    };

    root.addEventListener('mouseover', onOver);
    root.addEventListener('mouseout', onOut);
    root.addEventListener('focusin', onFocusIn);
    root.addEventListener('focusout', onFocusOut);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', hide, { passive: true });
    return () => {
      root.removeEventListener('mouseover', onOver);
      root.removeEventListener('mouseout', onOut);
      root.removeEventListener('focusin', onFocusIn);
      root.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', hide);
      hide();
    };
  }, [rootRef, show, hide, contentKey]);

  if (!card || card.preview === 'loading' || card.preview === null) return null;

  const rect = card.anchor.getBoundingClientRect();
  const width = 340;
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
  const p = card.preview;
  const typeLabel = p.type ? (TYPE_LABEL.get(p.type.toLowerCase()) ?? p.type) : null;

  return createPortal(
    <div
      id={tooltipId}
      className="hovercard"
      role="tooltip"
      style={{ position: 'fixed', top: rect.bottom + 8, left, zIndex: 50, width }}
    >
      {(typeLabel || p.updatedAt) && (
        <div className="row" style={{ justifyContent: 'space-between' }}>
          {typeLabel ? <span className="badge">{typeLabel}</span> : <span />}
          {p.updatedAt && (
            <span className="faint" style={{ fontSize: 12 }}>
              {timeAgo(p.updatedAt)}
            </span>
          )}
        </div>
      )}
      <strong className="disp" style={{ fontSize: 15, lineHeight: '20px' }}>
        {p.title ?? card.path.split('/').pop() ?? card.path}
      </strong>
      {p.summary && <span className="muted">{p.summary}</span>}
      {p.secrets === 'open' && <span className="badge b-warn">contiene posibles secretos</span>}
      <span className="faint mono" style={{ fontSize: 11 }}>
        {card.path}
      </span>
    </div>,
    document.body,
  );
}
