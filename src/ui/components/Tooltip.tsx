import { useEffect, useState } from 'react';

/**
 * Veyra's own hover tips, in place of Windows' plain ones: they appear a
 * moment after you rest on a control, in the app's style, and show its
 * keyboard shortcut as a key cap. Every control keeps writing a normal
 * `title`; this takes it over the first time the pointer arrives.
 */

const DELAY_MS = 450;
/** A shortcut written in brackets in a title, e.g. "Play / pause (Space)" or "Sound shaper (F8): ...". */
const SHORTCUT = /\s*\(((?:Ctrl\+|Shift\+|Alt\+)*(?:F\d{1,2}|Space|Esc|Del|Enter|[A-Z0-9]))\)/;

interface Tip { text: string; keys: string | null; x: number; y: number; below: boolean }

function adopt(el: HTMLElement): string | null {
  const title = el.getAttribute('title');
  if (title !== null) {
    el.removeAttribute('title');
    el.dataset.tip = title;
    // Keep an accessible name for icon-only controls that only had a title.
    if (!el.getAttribute('aria-label') && !el.textContent?.trim()) el.setAttribute('aria-label', title);
    else if (!el.getAttribute('aria-description')) el.setAttribute('aria-description', title);
  }
  return el.dataset.tip ?? null;
}

export function TooltipHost() {
  const [tip, setTip] = useState<Tip | null>(null);
  useEffect(() => {
    let timer = 0;
    let current: HTMLElement | null = null;
    const hide = () => { window.clearTimeout(timer); current = null; setTip(null); };
    const over = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || document.body.classList.contains('dragging')) return;
      const el = (e.target as HTMLElement | null)?.closest?.('[title],[data-tip]') as HTMLElement | null;
      if (el === current) return;
      hide();
      if (!el) return;
      const text = adopt(el);
      if (!text) return;
      current = el;
      timer = window.setTimeout(() => {
        if (current !== el || !el.isConnected) return;
        const r = el.getBoundingClientRect();
        const m = SHORTCUT.exec(text);
        const below = r.bottom + 60 < window.innerHeight;
        setTip({
          text: m ? text.replace(m[0], '') : text,
          keys: m ? m[1] : null,
          x: Math.min(window.innerWidth - 16, Math.max(16, r.left + r.width / 2)),
          y: below ? r.bottom + 6 : r.top - 6,
          below,
        });
      }, DELAY_MS);
    };
    // A title set later (React re-render) goes back into data-tip on the next hover.
    window.addEventListener('pointerover', over, true);
    window.addEventListener('pointerdown', hide, true);
    window.addEventListener('keydown', hide, true);
    window.addEventListener('wheel', hide, { capture: true, passive: true });
    window.addEventListener('blur', hide);
    return () => {
      window.removeEventListener('pointerover', over, true);
      window.removeEventListener('pointerdown', hide, true);
      window.removeEventListener('keydown', hide, true);
      window.removeEventListener('wheel', hide, true);
      window.removeEventListener('blur', hide);
    };
  }, []);
  if (!tip) return null;
  return (
    <div className={`tip${tip.below ? '' : ' above'}`} role="tooltip" style={{ left: tip.x, top: tip.y }} data-testid="tooltip">
      <span>{tip.text}</span>
      {tip.keys && <kbd>{tip.keys}</kbd>}
    </div>
  );
}
