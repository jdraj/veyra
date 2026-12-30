/** Minimal line icons, 16px, drawn with currentColor. */
const P = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

export const Icon = {
  play: () => <svg {...P}><path d="M5 3.5v9l7-4.5z" fill="currentColor" stroke="none" /></svg>,
  pause: () => <svg {...P}><rect x="4" y="3.5" width="3" height="9" rx="0.75" fill="currentColor" stroke="none" /><rect x="9" y="3.5" width="3" height="9" rx="0.75" fill="currentColor" stroke="none" /></svg>,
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
  close: () => <svg {...P}><path d="m4 4 8 8M12 4l-8 8" /></svg>,
  plus: () => <svg {...P}><path d="M8 3v10M3 8h10" /></svg>,
  piano: () => <svg {...P}><rect x="2" y="3" width="12" height="10" rx="1" /><path d="M5.5 3v6M8 3v6M10.5 3v6M4.5 9h2M9.5 9h2" /></svg>,
  guitar: () => <svg {...P}><path d="m9.5 6.5 4-4M12 2l2 2M9.5 6.5a2.6 2.6 0 0 0-3.4.4c-.6.7-.4 1.4-1.3 2-1 .5-2.6.5-2.6 2.4 0 1.5 1.2 2.7 2.7 2.7 1.9 0 1.9-1.6 2.4-2.6.6-.9 1.3-.7 2-1.3a2.6 2.6 0 0 0 .2-3.6z" /><circle cx="6.5" cy="9.5" r=".8" /></svg>,
  wave: () => <svg {...P}><path d="M1.5 8c1.5-5 3-5 4.3 0s2.8 5 4.3 0 2.9-5 4.4 0" /></svg>,
  cloud: () => <svg {...P}><path d="M4.5 12.5a3 3 0 0 1-.3-6 4 4 0 0 1 7.6-.6 3.3 3.3 0 0 1 .2 6.6z" /></svg>,
  kick: () => <svg {...P}><circle cx="8" cy="8" r="5.5" /><circle cx="8" cy="8" r="2" /></svg>,
  snare: () => <svg {...P}><ellipse cx="8" cy="6" rx="5.5" ry="2" /><path d="M2.5 6v4c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2V6M5 7.8v4M11 7.8v4" /></svg>,
  hat: () => <svg {...P}><path d="M2 7.5h12M4 7.5c0-1.4 1.8-2.5 4-2.5s4 1.1 4 2.5M8 7.5V14M6 14h4M8 2v3" /></svg>,
  bass: () => <svg {...P}><path d="M2 12c2 0 2-8 4-8s2 8 4 8 2-4 4-4" /></svg>,
  clap: () => <svg {...P}><path d="M5 9 3.5 5.5a1 1 0 0 1 1.8-.8L7 8M7 8 5.7 3.6a1 1 0 0 1 1.9-.5L9 7.5M9 7.5V4a1 1 0 0 1 2 0v5.5c0 2.5-1.5 4.5-4 4.5-1.5 0-2.5-1-3.2-2.3L2.6 9.5a1 1 0 0 1 1.7-1z" /></svg>,
  perc: () => <svg {...P}><path d="M4 4h8l-1 9H5z" /><path d="M4 4c0-1 1.8-1.5 4-1.5S12 3 12 4" /></svg>,
  fx: () => <svg {...P}><path d="M8 2v3M8 11v3M2 8h3M11 8h3M3.8 3.8l2 2M10.2 10.2l2 2M3.8 12.2l2-2M10.2 5.8l2-2" /></svg>,
  sparkle: () => <svg {...P}><path d="M8 2c.6 3 1.8 4.4 5 5-3.2.6-4.4 2-5 5-.6-3-1.8-4.4-5-5 3.2-.6 4.4-2 5-5z" /></svg>,
  grid: () => <svg {...P}><rect x="2" y="2" width="5" height="5" rx="1" /><rect x="9" y="2" width="5" height="5" rx="1" /><rect x="2" y="9" width="5" height="5" rx="1" /><rect x="9" y="9" width="5" height="5" rx="1" /></svg>,
  folder: () => <svg {...P}><path d="M2 4.5h4.2L7.7 6H14v6.5H2z" /></svg>,
  note: () => <svg {...P}><path d="M6 12V3.5l7-1.5v8.5" /><circle cx="4.5" cy="12" r="1.7" /><circle cx="11.5" cy="10.5" r="1.7" /></svg>,
  keys: () => <svg {...P}><rect x="1.5" y="4" width="13" height="8" rx="1" /><path d="M4 4v5M6.5 4v5M9.5 4v5M12 4v5" /></svg>,
  user: () => <svg {...P}><path d="M2 4.5h4.2L7.7 6H14v6.5H2zM8 8v3M6.5 9.5h3" /></svg>,
  mute: () => <svg {...P}><path d="M3 6h2.5L9 3v10L5.5 10H3zM11 6l3 4M14 6l-3 4" /></svg>,
  pencil: () => <svg {...P}><path d="M10.5 2.5 13.5 5.5 5.5 13.5H2.5v-3zM9 4l3 3" /></svg>,
  select: () => <svg {...P}><path d="M2.5 5V2.5H5M11 2.5h2.5V5M13.5 11v2.5H11M5 13.5H2.5V11" /><path d="M6.5 6.5h3v3h-3z" fill="currentColor" stroke="none" /></svg>,
  violet: () => <svg {...P}><circle cx="8" cy="8.5" r="4" /><path d="M8 8.5 10 5.8" /><path d="M2.6 12.6a6.6 6.6 0 1 1 10.8 0" strokeDasharray="0.1 2.6" /></svg>,
  shaper: () => <svg {...P}><path d="M2 13 4.5 3 8 8.5h3.5L14 13" /><circle cx="4.5" cy="3" r="1" fill="currentColor" /><circle cx="8" cy="8.5" r="1" fill="currentColor" /></svg>,
  // Play modes: a row of steps that loops, and clips laid out along a timeline.
  pattern: () => <svg {...P}><rect x="2" y="6" width="2.5" height="4" rx=".6" fill="currentColor" stroke="none" /><rect x="5.5" y="6" width="2.5" height="4" rx=".6" /><rect x="9" y="6" width="2.5" height="4" rx=".6" fill="currentColor" stroke="none" /><path d="M13.5 5.5v5M2 3h9.5l-1.5-1.3M2 13h11.5" /></svg>,
  song: () => <svg {...P}><path d="M2 2.5v11" /><rect x="4" y="3" width="5" height="2.6" rx=".7" fill="currentColor" stroke="none" /><rect x="7" y="6.7" width="6.5" height="2.6" rx=".7" /><rect x="4" y="10.4" width="8" height="2.6" rx=".7" fill="currentColor" stroke="none" /></svg>,
  help: () => <svg {...P}><circle cx="8" cy="8" r="6" /><path d="M6.3 6.2a1.8 1.8 0 0 1 3.4.6c0 1.2-1.7 1.4-1.7 2.6M8 11.5v.01" /></svg>,
  key: () => <svg {...P}><circle cx="5" cy="8" r="2.8" /><path d="M7.8 8H14M12 8v2.3M10 8v1.6" /></svg>,
  star: () => <svg {...P}><path d="M8 2.2l1.75 3.6 3.95.55-2.86 2.77.68 3.93L8 11.2l-3.52 1.85.68-3.93L2.3 6.35l3.95-.55z" /></svg>,
};

export type IconName = keyof typeof Icon;

/** An icon by name, at any size. */
export function Glyph({ name, size = 16 }: { name: IconName; size?: number }) {
  const C = Icon[name];
  return <span className="glyph" style={{ width: size, height: size }} aria-hidden><C /></span>;
}

/** The Veyra mark: a single signal line with one strong peak. */
export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-label="Veyra">
      <path d="M3 17.5h7l3-10 5.5 17 3-11 1.8 4H29" fill="none" stroke="var(--accent)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
