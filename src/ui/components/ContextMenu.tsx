import { useEffect, useSyncExternalStore } from 'react';

export interface MenuItem { label: string; action: () => void }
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
  const y = Math.min(menu.y, window.innerHeight - 40 - menu.items.length * 30);
  return (
    <div className="menu" style={{ left: x, top: y }} onPointerDown={(e) => e.stopPropagation()} role="menu">
      {menu.title && <div className="title">{menu.title}</div>}
      {menu.items.map((it) => (
        <button key={it.label} role="menuitem" onClick={() => { closeMenu(); it.action(); }}>{it.label}</button>
      ))}
    </div>
  );
}
