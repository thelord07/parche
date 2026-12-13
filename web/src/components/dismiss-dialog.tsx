/**
 * DismissDialog — diálogo accesible de "No es un secreto" (PARCHE-014).
 *
 * Elige un motivo (radiogroup, dummy/test/false_positive/other) y una nota
 * opcional (≤200 caracteres, con contador) y confirma. Nunca muestra ni
 * pide el valor, la línea o el fingerprint del secreto — solo el motivo.
 *
 * Accesibilidad:
 *  - role="dialog" + aria-modal="true" + aria-labelledby
 *  - radiogroup etiquetado (aria-labelledby) y operable con flechas/Enter
 *  - Esc cierra, foco atrapado dentro, foco inicial en el primer radio
 *  - el llamador es responsable de devolver el foco al disparador al cerrar
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { DismissReason } from '../api.ts';

export const DISMISS_REASON_OPTIONS: Array<{ value: DismissReason; label: string }> = [
  { value: 'dummy', label: 'de juguete' },
  { value: 'test', label: 'de prueba' },
  { value: 'false_positive', label: 'falso positivo' },
  { value: 'other', label: 'otro' },
];

export const DISMISS_REASON_LABELS: Record<DismissReason, string> = Object.fromEntries(
  DISMISS_REASON_OPTIONS.map((o) => [o.value, o.label]),
) as Record<DismissReason, string>;

const NOTE_MAX = 200;

export interface DismissDialogProps {
  /** Descripción de lo que se va a descartar — nunca el valor, solo kind/alcance. */
  heading: string;
  /** Mensaje de resultado a mostrar (ya enviado, idempotente, error, parcial…). */
  resultMessage?: string | null;
  /** true mientras hay un POST en curso — deshabilita los controles. */
  submitting: boolean;
  /** true cuando ya se puede cerrar en vez de seguir editando (tras un resultado final). */
  done: boolean;
  onConfirm: (reason: DismissReason, note: string) => void;
  onCancel: () => void;
}

export function DismissDialog({
  heading,
  resultMessage,
  submitting,
  done,
  onConfirm,
  onCancel,
}: DismissDialogProps) {
  const [reason, setReason] = useState<DismissReason>('dummy');
  const [note, setNote] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);
  const firstRadioRef = useRef<HTMLInputElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (done) {
      closeBtnRef.current?.focus();
    } else {
      firstRadioRef.current?.focus();
    }
    // Solo al montar/cambiar `done` — el foco inicial no debe moverse en cada tecleo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onCancel]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key !== 'Tab') return;
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
      'input:not([disabled]), button:not([disabled]), textarea:not([disabled])',
    );
    if (!focusable || focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;
    if (e.shiftKey) {
      if (document.activeElement === first) {
        e.preventDefault();
        last.focus();
      }
    } else if (document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }, []);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: overlay is a backdrop dismiss target, keyboard is handled via Esc on document
    // biome-ignore lint/a11y/useKeyWithClickEvents: same rationale; Esc handler on document covers keyboard users
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '0 16px',
        background: 'rgba(0,0,0,0.55)',
      }}
      onClick={onCancel}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="dismiss-dialog-title"
        onKeyDown={handleKeyDown}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 440,
          borderRadius: 8,
          border: '1px solid var(--border)',
          background: 'var(--card)',
          padding: 24,
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
          boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
        }}
      >
        <h2
          id="dismiss-dialog-title"
          style={{ margin: 0, fontSize: 16, fontWeight: 600, color: 'var(--text)' }}
        >
          No es un secreto
        </h2>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>{heading}</p>

        {!done && (
          <>
            <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'contents' }}>
              <div
                role="radiogroup"
                aria-labelledby="dismiss-reason-label"
                style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
              >
                <span
                  id="dismiss-reason-label"
                  style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)' }}
                >
                  Motivo
                </span>
                {DISMISS_REASON_OPTIONS.map((opt, idx) => (
                  <label
                    key={opt.value}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: 14,
                      color: 'var(--text)',
                      cursor: submitting ? 'default' : 'pointer',
                    }}
                  >
                    <input
                      ref={idx === 0 ? firstRadioRef : undefined}
                      type="radio"
                      name="dismiss-reason"
                      value={opt.value}
                      checked={reason === opt.value}
                      disabled={submitting}
                      onChange={() => setReason(opt.value)}
                    />
                    {opt.label}
                  </label>
                ))}
              </div>
            </fieldset>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label
                htmlFor="dismiss-note"
                style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)' }}
              >
                Nota (opcional)
              </label>
              <textarea
                id="dismiss-note"
                aria-describedby="dismiss-note-count"
                value={note}
                disabled={submitting}
                maxLength={NOTE_MAX}
                rows={3}
                onChange={(e) => setNote(e.target.value.slice(0, NOTE_MAX))}
                style={{
                  resize: 'vertical',
                  padding: 8,
                  borderRadius: 5,
                  border: '1px solid var(--border)',
                  background: 'var(--bg2)',
                  color: 'var(--text)',
                  fontSize: 13,
                  fontFamily: "'Instrument Sans', sans-serif",
                }}
              />
              <span
                id="dismiss-note-count"
                style={{ fontSize: 12, color: 'var(--muted)', alignSelf: 'flex-end' }}
              >
                {note.length}/{NOTE_MAX}
              </span>
            </div>
          </>
        )}

        {resultMessage && (
          <p role="status" style={{ margin: 0, fontSize: 13, color: 'var(--warn-text)' }}>
            {resultMessage}
          </p>
        )}

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          {!done && (
            <button
              type="button"
              onClick={onCancel}
              disabled={submitting}
              style={{
                height: 36,
                padding: '0 16px',
                borderRadius: 5,
                border: '1px solid var(--border)',
                background: 'transparent',
                color: 'var(--text)',
                fontSize: 13,
                fontWeight: 500,
                cursor: submitting ? 'not-allowed' : 'pointer',
              }}
            >
              Cancelar
            </button>
          )}
          <button
            ref={closeBtnRef}
            type="button"
            onClick={done ? onCancel : () => onConfirm(reason, note)}
            disabled={submitting}
            style={{
              height: 36,
              padding: '0 16px',
              borderRadius: 5,
              border: '1px solid transparent',
              background: 'var(--accent)',
              color: 'var(--bg)',
              fontSize: 13,
              fontWeight: 600,
              cursor: submitting ? 'not-allowed' : 'pointer',
              opacity: submitting ? 0.7 : 1,
            }}
          >
            {submitting ? 'Procesando…' : done ? 'Cerrar' : 'Confirmar'}
          </button>
        </div>
      </div>
    </div>
  );
}
