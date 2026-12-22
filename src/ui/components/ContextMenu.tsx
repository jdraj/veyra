import { Fragment, useEffect, useSyncExternalStore } from 'react';

/** `section`: a small heading above this item, starting a new group. */
export interface MenuItem { label: string; action: () => void; section?: string }
interface MenuState { x: number; y: number; title?: string; items: MenuItem[] }

let current: MenuState | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

export function openMenu(x: number, y: number, items: MenuItem[], title?: string): void {
  current = { x, y, items, title };
  emit();
}
export function closeMenu(): void {
  current = null;
  emit();
}

export function ContextMenuHost() {
  const menu = useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => current);
  useEffect(() => {
    if (!menu) return;
    const close = () => closeMenu();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') closeMenu(); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', key); };
  }, [menu]);
  if (!menu) return null;
  const x = Math.min(menu.x, window.innerWidth - 200);
  // Long menus slide up to fit, and scroll if they are taller than the window.
  const tall = menu.items.reduce((h, it) => h + 30 + (it.section ? 30 : 0), 40);
  const y = Math.max(8, Math.min(menu.y, window.innerHeight - tall));
  return (
    <div className="menu" style={{ left: x, top: y }} onPointerDown={(e) => e.stopPropagation()} role="menu">
      {menu.title && <div className="title">{menu.title}</div>}
      {menu.items.map((it) => (
        <Fragment key={it.label}>
          {it.section && <div className="title">{it.section}</div>}
          <button role="menuitem" onClick={() => { closeMenu(); it.action(); }}>{it.label}</button>
        </Fragment>
      ))}
    </div>
  );
}
