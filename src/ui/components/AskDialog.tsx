import { useEffect, useRef, useSyncExternalStore } from 'react';

/**
 * Veyra's own question box, in place of the browser's and Windows' grey
 * ones: a title, a line of detail and two or three buttons. `ask` returns
 * the value of the button you pressed; Esc or clicking outside cancels.
 */

export interface AskButton<T extends string> {
  label: string;
  value: T;
  /** The highlighted button, which Enter presses. */
  primary?: boolean;
  /** Red-ish text, for "this loses something". */
  danger?: boolean;
  title?: string;
}

interface Question {
  title: string;
  body?: string;
  buttons: AskButton<string>[];
  cancel: string;
  testId?: string;
  resolve: (value: string) => void;
}

let current: Question | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

export function ask<T extends string>(q: { title: string; body?: string; buttons: AskButton<T>[]; cancel: T; testId?: string }): Promise<T> {
  current?.resolve(current.cancel); // only one question at a time
  return new Promise<T>((resolve) => {
    current = { ...q, resolve: (v) => { current = null; emit(); resolve(v as T); } };
    emit();
  });
}

/** Mount once, near the root. */
export function AskDialogHost() {
  const q = useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => current);
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => { primary.current?.focus(); }, [q]);
  if (!q) return null;
  const onKey = (e: React.KeyboardEvent) => {
    e.stopPropagation(); // keep Space, Delete and friends away from the app behind
    if (e.key === 'Escape') q.resolve(q.cancel);
  };
  return (
    <div className="modal-back ask-back" onPointerDown={(e) => { if (e.target === e.currentTarget) q.resolve(q.cancel); }} onKeyDown={onKey}>
      <div className="modal ask" role="alertdialog" aria-modal="true" aria-label={q.title} data-testid={q.testId ?? 'ask-dialog'}>
        <h2>{q.title}</h2>
        {q.body && <p className="ask-body">{q.body}</p>}
        <div className="actions">
          {q.buttons.map((b) => (
            <button
              key={b.value}
              ref={b.primary ? primary : undefined}
              className={`btn${b.primary ? ' on' : ''}${b.danger ? ' danger' : ''}`}
              title={b.title}
              onClick={() => q.resolve(b.value)}
            >{b.label}</button>
          ))}
        </div>
      </div>
    </div>
  );
}
