import type { InputHTMLAttributes } from 'react';

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  id: string;
  hint?: string;
  error?: string;
  prefix?: string;
}

/** Campo de formulario (PARCHE-015): clases `.field/.label/.input/.help/.err`. */
export function Field({ label, id, hint, error, prefix, style, ...rest }: FieldProps) {
  const hintId = `${id}-hint`;
  return (
    <div className="field">
      <label htmlFor={id} className="label">
        {label}
      </label>
      <div
        className={`input${error ? ' is-error' : ''}`}
        style={{ display: 'flex', alignItems: 'center', padding: 0, overflow: 'hidden' }}
      >
        {prefix && (
          <span
            className="mono muted"
            style={{ padding: '0 0 0 12px', whiteSpace: 'nowrap', fontSize: 13 }}
          >
            {prefix}
          </span>
        )}
        <input
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? hintId : undefined}
          style={{
            flex: 1,
            minWidth: 0,
            height: '100%',
            padding: prefix ? '0 12px 0 0' : '0 12px',
            border: 0,
            background: 'transparent',
            color: 'var(--fg)',
            fontFamily: prefix ? 'var(--font-mono)' : 'inherit',
            fontSize: prefix ? 13 : 15,
            outline: 'none',
            ...style,
          }}
          {...rest}
        />
      </div>
      {error && (
        <span id={hintId} className="err" role="alert">
          {error}
        </span>
      )}
      {!error && hint && (
        <span id={hintId} className="help">
          {hint}
        </span>
      )}
    </div>
  );
}
