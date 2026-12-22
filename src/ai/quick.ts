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
  { id: 'tighter', label: 'Tighter', words: ['tighter', 'shorter', 'less ring', 'too long', 'less tail', 'snappier'] },
  { id: 'longer', label: 'Longer tail', words: ['longer', 'longer tail', 'more sustain', 'more tail', 'too short', 'let it ring'] },
  { id: 'faster', label: 'Faster', words: ['faster', 'speed up', 'more tempo', 'too slow', 'quicker'] },
  { id: 'slower', label: 'Slower', words: ['slower', 'slow down', 'less tempo', 'too fast'] },
] as const;
export type QuickFixId = (typeof QUICK_FIXES)[number]['id'];

/** Song-wide quick fixes when the focus is the whole song. */
export const SONG_FIXES: readonly QuickFixId[] = ['space', 'dry', 'louder', 'quieter', 'faster', 'slower'];
/** These change the whole song whatever is in focus. */
export const SONG_ONLY: readonly QuickFixId[] = ['faster', 'slower'];
/** Quick fixes that work with the whole song in focus. */
export const worksSongWide = (id: QuickFixId) => SONG_FIXES.includes(id);

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;

interface EqNow { low_db: number; mid_db: number; mid_hz: number; high_db: number }
interface Summary {
  tempo_bpm: number;
  master: { volume_db: number | null };
  shared_effects: { reverb_decay_s: number };
  channels: {
    target: string; kind: string; eq: EqNow;
    mixer: { volume_db: number | null; reverb_send: number; delay_send: number; compressor: { on: boolean; threshold_db: number; ratio: number } };
    envelope?: { release_s: number };
    drum_sounds?: { target: string; level: number; eq?: EqNow; envelope: { enabled: boolean; decay_s?: number } }[];
  }[];
}

/**
 * Carry out one quick fix on a project draft. `target` is the focus (a channel
 * id or "drums:N"), or null for the whole song. `amount` scales the move: 0.5
 * for "a bit", 2 for "a lot". Returns the change lines for the person; empty
 * if it could not apply.
 */
export function runQuickFix(p: Project, id: QuickFixId, target: string | null, soundName: SoundName, nameOf: (t: string) => string, amount = 1): string[] {
  const k = amount;
  const s = describeProject(p, soundName) as Summary;
  const changes: string[] = [];
  const call = (name: string, input: Record<string, unknown>) => {
    const out = runTool(p, name, input, soundName, nameOf);
    if (!out.isError && out.change && !changes.includes(out.change)) changes.push(out.change);
  };

  if (SONG_ONLY.includes(id)) {
    call('set_song', { tempo_bpm: Math.round(s.tempo_bpm + (id === 'faster' ? 5 : -5) * k) });
    return changes;
  }
  if (target === null) {
    const vol = s.master.volume_db ?? -40;
    if (id === 'louder') call('set_song', { master_volume_db: r1(clamp(vol + 1.5 * k, -40, 3.8)) });
    else if (id === 'quieter') call('set_song', { master_volume_db: r1(clamp(vol - 1.5 * k, -40, 3.8)) });
    else if (id === 'space') call('set_song', { reverb_decay_s: r1(clamp(s.shared_effects.reverb_decay_s + 0.5 * k, 0.3, 6)) });
    else if (id === 'dry') call('set_song', { reverb_decay_s: r1(clamp(s.shared_effects.reverb_decay_s - 0.5 * k, 0.3, 6)) });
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
    case 'brighter': call('set_eq', { target, high_db: g(eq.high_db + 3 * k) }); break;
    case 'darker': call('set_eq', { target, high_db: g(eq.high_db - 3 * k) }); break;
    case 'warmer': call('set_eq', { target, low_db: g(eq.low_db + 2 * k), high_db: g(eq.high_db - 1 * k) }); break;
    case 'clean': {
      // A wide cut in the low mids, where mud builds up. Deepen it if it's already there.
      const already = Math.abs(eq.mid_hz - 300) < 60 && eq.mid_db < 0;
      call('set_eq', { target, mid_hz: 300, mid_q: 1.2, mid_db: g((already ? eq.mid_db : 0) - 3 * k) });
      break;
    }
    case 'punch':
      if (pad) call('set_eq', { target, low_db: g(eq.low_db + 2 * k), high_db: g(eq.high_db + 1.5 * k) });
      else {
        call('set_mixer', { target, compressor_on: true, compressor_threshold_db: Math.min(m.compressor.on ? m.compressor.threshold_db : 0, -18), compressor_ratio: Math.max(m.compressor.on ? m.compressor.ratio : 1, 4) });
        call('set_eq', { target, low_db: g(eq.low_db + 1.5 * k) });
      }
      break;
    // Drum sounds share the drum channel's sends, so space and dryness go there.
    case 'space': call('set_mixer', { target: channel.target, reverb_send: r2(clamp(m.reverb_send + 0.15 * k, 0, 1)) }); break;
    case 'dry': call('set_mixer', { target: channel.target, reverb_send: r2(clamp(m.reverb_send - 0.15 * k, 0, 1)), delay_send: r2(clamp(m.delay_send - 0.1 * k, 0, 1)) }); break;
    case 'louder':
    case 'quieter': {
      const up = id === 'louder';
      if (pad) call('set_mixer', { target, level: r2(clamp(pad.level + (up ? 0.1 : -0.1) * k, 0, 1)) });
      else call('set_mixer', { target, volume_db: r1(clamp((m.volume_db ?? -40) + (up ? 2 : -2) * k, -40, 3.8)) });
      break;
    }
    case 'tighter':
    case 'longer': {
      // Shorter or longer tails: a drum sound's decay, an instrument's release.
      const f = Math.pow(id === 'tighter' ? 0.7 : 1.4, k);
      const r3 = (v: number) => Math.round(v * 1000) / 1000;
      if (pad) call('set_envelope', { target, enabled: true, decay_s: r3(clamp((pad.envelope.decay_s ?? 0.4) * f, 0.02, 4)) });
      else if (channel.envelope) call('set_envelope', { target, release_s: r3(clamp(channel.envelope.release_s * f, 0.01, 10)) });
      break;
    }
    default: break;
  }
  return changes;
}

const FILLER = new Set(['make', 'it', 'its', "it's", 'the', 'a', 'an', 'please', 'pls', 'sound', 'sounds', 'this', 'that', 'is', 'too', 'more', 'can', 'you', 'just', 'some', 'turn', 'little']);
/** Words that make the move bigger or smaller. */
const BIG = new Set(['lot', 'much', 'way', 'loads', 'heaps', 'very', 'really', 'super', 'lots']);
const SMALL = new Set(['bit', 'tad', 'touch', 'slightly', 'abit', 'subtly', 'tiny', 'smidge', 'hair']);

/**
 * Recognise a typed message that is just a quick fix, like "make it brighter"
 * or "kick punchier". Anything with other words (another sound's name, a
 * question, a number) goes to the AI, so nothing is guessed. `focusWords` are
 * the words of the focused sound's name, which may appear.
 */
export function matchQuickFix(text: string, focusWords: string[]): { id: QuickFixId; amount: number } | null {
  const clean = text.toLowerCase().replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean || clean.split(' ').length > 8) return null;
  const focus = new Set(focusWords.map((w) => w.toLowerCase()));
  // Longest phrases first, so "less bright" wins over "bright".
  const all = QUICK_FIXES.flatMap((f) => f.words.map((w) => ({ id: f.id, w }))).sort((a, b) => b.w.length - a.w.length);
  for (const { id, w } of all) {
    const at = ` ${clean} `.indexOf(` ${w} `);
    if (at < 0) continue;
    const rest = `${clean.slice(0, at)} ${clean.slice(at + w.length)}`.split(' ').filter(Boolean);
    if (!rest.every((x) => FILLER.has(x) || focus.has(x) || BIG.has(x) || SMALL.has(x))) continue;
    // "a little" alone is small; "a lot" or "much" is big.
    const big = rest.some((x) => BIG.has(x));
    const small = rest.some((x) => SMALL.has(x)) || (rest.includes('little') && !big);
    return { id, amount: big ? 2 : small ? 0.5 : 1 };
  }
  return null;
}
