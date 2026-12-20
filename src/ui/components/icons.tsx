/** Minimal line icons, 16px, drawn with currentColor. */
const P = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

export const Icon = {
  play: () => <svg {...P}><path d="M5 3.5v9l7-4.5z" fill="currentColor" stroke="none" /></svg>,
  stop: () => <svg {...P}><rect x="4" y="4" width="8" height="8" rx="1" fill="currentColor" stroke="none" /></svg>,
  loop: () => <svg {...P}><path d="M3 7V6a2 2 0 0 1 2-2h7l-2-2M13 9v1a2 2 0 0 1-2 2H4l2 2" /></svg>,
  metronome: () => <svg {...P}><path d="M6 2h4l3 12H3zM8 10l4-6M5 11h6" /></svg>,
  undo: () => <svg {...P}><path d="M5 4 2 7l3 3M2 7h8a4 4 0 0 1 0 8H8" /></svg>,
  redo: () => <svg {...P}><path d="m11 4 3 3-3 3M14 7H6a4 4 0 0 0 0 8h2" /></svg>,
  file: () => <svg {...P}><path d="M4 2h5l3 3v9H4zM9 2v3h3" /></svg>,
  open: () => <svg {...P}><path d="M2 4h4l1.5 1.5H14V13H2zM2 7h12" /></svg>,
  save: () => <svg {...P}><path d="M3 2h8l2 2v10H3zM5 2v4h5V2M5 14v-4h6v4" /></svg>,
  midi: () => <svg {...P}><circle cx="8" cy="8" r="6" /><circle cx="5" cy="8" r=".6" fill="currentColor" /><circle cx="11" cy="8" r=".6" fill="currentColor" /><circle cx="8" cy="5" r=".6" fill="currentColor" /><circle cx="6" cy="6" r=".6" fill="currentColor" /><circle cx="10" cy="6" r=".6" fill="currentColor" /></svg>,
  record: () => <svg {...P}><circle cx="8" cy="8" r="4.5" fill="currentColor" stroke="none" /></svg>,
  search: () => <svg {...P}><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3.5 3.5" /></svg>,
  chevron: () => <svg {...P} width={12} height={12}><path d="m6 4 4 4-4 4" /></svg>,
  export: () => <svg {...P}><path d="M8 2v8M5 7l3 3 3-3M3 11v3h10v-3" /></svg>,
  speaker: () => <svg {...P}><path d="M3 6h2.5L9 3v10L5.5 10H3zM11.5 5.5a3.5 3.5 0 0 1 0 5" /></svg>,
};

/** The Veyra mark: a single signal line with one strong peak. */
export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-label="Veyra">
      <path d="M3 17.5h7l3-10 5.5 17 3-11 1.8 4H29" fill="none" stroke="var(--accent)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
