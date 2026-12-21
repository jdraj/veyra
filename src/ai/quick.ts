import type { Project } from '../project/model';
import { describeProject, type SoundName } from './describe';
import { runTool } from './tools';

/**
 * Quick fixes: common requests Veyra carries out by itself, instantly and
 * without the internet. Each one is a small, fixed producer's move made with
 * the same tools the AI uses, relative to the current settings, so pressing
 * "Brighter" twice makes it brighter again. The AI is only needed for
 * anything beyond these.
 */

export const QUICK_FIXES = [
  { id: 'brighter', label: 'Brighter', words: ['brighter', 'more bright', 'more air', 'more top', 'crisper', 'less dull', 'too dull', 'dull'] },
  { id: 'darker', label: 'Darker', words: ['darker', 'less bright', 'too bright', 'softer top', 'less harsh', 'too harsh', 'harsh'] },
  { id: 'warmer', label: 'Warmer', words: ['warmer', 'more warmth', 'fuller', 'too thin', 'thin'] },
  { id: 'clean', label: 'Less muddy', words: ['less muddy', 'too muddy', 'muddy', 'cleaner', 'clearer', 'less boomy', 'boomy'] },
  { id: 'punch', label: 'Punchier', words: ['punchier', 'more punch', 'more punchy', 'punchy', 'hit harder', 'harder'] },
  { id: 'space', label: 'More space', words: ['more space', 'more reverb', 'wetter', 'roomier', 'more room', 'more ambience'] },
  { id: 'dry', label: 'Drier', words: ['drier', 'dryer', 'less reverb', 'less space', 'too wet'] },
  { id: 'louder', label: 'Louder', words: ['louder', 'more volume', 'turn up', 'too quiet', 'up'] },
  { id: 'quieter', label: 'Quieter', words: ['quieter', 'less loud', 'turn down', 'too loud', 'lower', 'down'] },
] as const;
export type QuickFixId = (typeof QUICK_FIXES)[number]['id'];

/** Song-wide quick fixes when the focus is the whole song. */
export const SONG_FIXES: readonly QuickFixId[] = ['space', 'dry', 'louder', 'quieter'];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;

interface EqNow { low_db: number; mid_db: number; mid_hz: number; high_db: number }
interface Summary {
  master: { volume_db: number | null };
  shared_effects: { reverb_decay_s: number };
  channels: {
    target: string; kind: string; eq: EqNow;
    mixer: { volume_db: number | null; reverb_send: number; delay_send: number; compressor: { on: boolean; threshold_db: number; ratio: number } };
    drum_sounds?: { target: string; level: number; eq?: EqNow }[];
  }[];
}

/**
 * Carry out one quick fix on a project draft. `target` is the focus (a channel
 * id or "drums:N"), or null for the whole song. Returns the change lines for
 * the person; empty if it could not apply.
 */
export function runQuickFix(p: Project, id: QuickFixId, target: string | null, soundName: SoundName, nameOf: (t: string) => string): string[] {
  const s = describeProject(p, soundName) as Summary;
  const changes: string[] = [];
  const call = (name: string, input: Record<string, unknown>) => {
    const out = runTool(p, name, input, soundName, nameOf);
    if (!out.isError && out.change && !changes.includes(out.change)) changes.push(out.change);
  };

  if (target === null) {
    const vol = s.master.volume_db ?? -40;
    if (id === 'louder') call('set_song', { master_volume_db: r1(clamp(vol + 1.5, -40, 3.8)) });
    else if (id === 'quieter') call('set_song', { master_volume_db: r1(clamp(vol - 1.5, -40, 3.8)) });
    else if (id === 'space') call('set_song', { reverb_decay_s: r1(clamp(s.shared_effects.reverb_decay_s + 0.5, 0.3, 6)) });
    else if (id === 'dry') call('set_song', { reverb_decay_s: r1(clamp(s.shared_effects.reverb_decay_s - 0.5, 0.3, 6)) });
    return changes;
  }

  const drums = s.channels.find((c) => c.drum_sounds);
  const pad = drums?.drum_sounds?.find((d) => d.target === target);
  const channel = pad ? drums! : s.channels.find((c) => c.target === target);
  if (!channel) return changes;
  const eq: EqNow = (pad ? pad.eq : channel.eq) ?? { low_db: 0, mid_db: 0, mid_hz: 1000, high_db: 0 };
  const g = (v: number) => r1(clamp(v, -12, 12));
  const m = channel.mixer;

  switch (id) {
    case 'brighter': call('set_eq', { target, high_db: g(eq.high_db + 3) }); break;
    case 'darker': call('set_eq', { target, high_db: g(eq.high_db - 3) }); break;
    case 'warmer': call('set_eq', { target, low_db: g(eq.low_db + 2), high_db: g(eq.high_db - 1) }); break;
    case 'clean': {
      // A wide cut in the low mids, where mud builds up. Deepen it if it's already there.
      const already = Math.abs(eq.mid_hz - 300) < 60 && eq.mid_db < 0;
      call('set_eq', { target, mid_hz: 300, mid_q: 1.2, mid_db: g((already ? eq.mid_db : 0) - 3) });
      break;
    }
    case 'punch':
      if (pad) call('set_eq', { target, low_db: g(eq.low_db + 2), high_db: g(eq.high_db + 1.5) });
      else {
        call('set_mixer', { target, compressor_on: true, compressor_threshold_db: Math.min(m.compressor.on ? m.compressor.threshold_db : 0, -18), compressor_ratio: Math.max(m.compressor.on ? m.compressor.ratio : 1, 4) });
        call('set_eq', { target, low_db: g(eq.low_db + 1.5) });
      }
      break;
    // Drum sounds share the drum channel's sends, so space and dryness go there.
    case 'space': call('set_mixer', { target: channel.target, reverb_send: r2(clamp(m.reverb_send + 0.15, 0, 1)) }); break;
    case 'dry': call('set_mixer', { target: channel.target, reverb_send: r2(clamp(m.reverb_send - 0.15, 0, 1)), delay_send: r2(clamp(m.delay_send - 0.1, 0, 1)) }); break;
    case 'louder':
    case 'quieter': {
      const up = id === 'louder';
      if (pad) call('set_mixer', { target, level: r2(clamp(pad.level + (up ? 0.1 : -0.1), 0, 1)) });
      else call('set_mixer', { target, volume_db: r1(clamp((m.volume_db ?? -40) + (up ? 2 : -2), -40, 3.8)) });
      break;
    }
  }
  return changes;
}

const FILLER = new Set(['make', 'it', 'its', "it's", 'the', 'a', 'an', 'bit', 'little', 'tad', 'touch', 'slightly', 'please', 'pls', 'sound', 'sounds', 'this', 'that', 'is', 'too', 'more', 'abit', 'can', 'you', 'just', 'some', 'lot', 'turn', 'way', 'much']);

/**
 * Recognise a typed message that is just a quick fix, like "make it brighter"
 * or "kick punchier". Anything with other words (another sound's name, a
 * question, a number) goes to the AI, so nothing is guessed. `focusWords` are
 * the words of the focused sound's name, which may appear.
 */
export function matchQuickFix(text: string, focusWords: string[]): QuickFixId | null {
  const clean = text.toLowerCase().replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean || clean.split(' ').length > 8) return null;
  const focus = new Set(focusWords.map((w) => w.toLowerCase()));
  // Longest phrases first, so "less bright" wins over "bright".
  const all = QUICK_FIXES.flatMap((f) => f.words.map((w) => ({ id: f.id, w }))).sort((a, b) => b.w.length - a.w.length);
  for (const { id, w } of all) {
    const at = ` ${clean} `.indexOf(` ${w} `);
    if (at < 0) continue;
    const rest = `${clean.slice(0, at)} ${clean.slice(at + w.length)}`.split(' ').filter(Boolean);
    if (rest.every((x) => FILLER.has(x) || focus.has(x))) return id;
  }
  return null;
}
