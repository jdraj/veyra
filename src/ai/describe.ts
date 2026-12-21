import { faderToDb, findChannel, padOfKey, PAD_ENV_DEFAULT, currentPattern, notesOf, padNoteKey, type Channel, type Project } from '../project/model';
import { EFFECT_SPECS, type Effect } from '../project/effects';

/**
 * What the AI assistant is told about the project: every channel and drum
 * sound with the settings it can change, in a compact JSON form. Notes are
 * only counted, because the assistant does not edit them.
 */

export type SoundName = (soundId: string) => string | undefined;

const r = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const db = (pos: number) => (pos <= 0 ? -60 : r(faderToDb(pos), 1));

function fx(list: Effect[] | undefined) {
  return (list ?? []).map((e) => {
    const settings: Record<string, number | string> = {};
    for (const p of EFFECT_SPECS[e.type].params) {
      const v = e.params[p.key];
      settings[p.key] = p.choices ? `${v} (${p.choices[v]})` : r(v, 3);
    }
    return { id: e.id, type: e.type, enabled: e.on, settings };
  });
}

function eq(e: Channel['eq']) {
  return { low_db: r(e.low, 1), low_hz: Math.round(e.lowFreq), mid_db: r(e.mid, 1), mid_hz: Math.round(e.midFreq), mid_q: r(e.midQ), high_db: r(e.high, 1), high_hz: Math.round(e.highFreq) };
}

function mixer(c: Channel) {
  return {
    volume_db: db(c.volume), pan: r(c.pan), mute: c.mute, solo: c.solo,
    reverb_send: r(c.sends.reverb), delay_send: r(c.sends.delay),
    compressor: { on: c.comp.on, threshold_db: r(c.comp.threshold, 1), ratio: r(c.comp.ratio, 1) },
  };
}

export function describeProject(p: Project, soundName: SoundName = () => undefined): unknown {
  const pat = currentPattern(p);
  const channels = p.channels.map((c) => {
    if (c.kind === 'drums') {
      return {
        target: c.id, kind: 'drum channel (all drum sounds play through it)', name: c.name,
        mixer: mixer(c), eq: eq(c.eq), effects: fx(c.effects),
        drum_sounds: c.pads.map((pd, i) => {
          const env = pd.env ?? PAD_ENV_DEFAULT;
          return {
            target: padNoteKey(i), name: soundName(pd.soundId) ?? pd.soundId, level: r(pd.gain),
            tuning_semitones: pd.pitch ?? 0,
            envelope: pd.env ? { enabled: true, attack_s: r(env.attack, 3), hold_s: r(env.hold, 3), decay_s: r(env.decay, 3) } : { enabled: false },
            ...(pd.eq ? { eq: eq(pd.eq) } : {}),
            effects: fx(pd.effects),
            steps_in_current_pattern: pat.rows[i]?.filter((v) => v > 0).length ?? 0,
          };
        }),
      };
    }
    const base = { target: c.id, name: c.name, mixer: mixer(c), eq: eq(c.eq), effects: fx(c.effects), notes_in_current_pattern: notesOf(pat, c.id).length };
    if (c.kind === 'synth') {
      const s = c.synth;
      return {
        ...base, kind: 'synth', preset: c.presetName,
        envelope: { attack_s: r(s.attack, 3), decay_s: r(s.decay, 3), sustain: r(s.sustain), release_s: r(s.release, 3) },
        tone: { wave: s.wave, cutoff_hz: Math.round(s.cutoff), resonance: r(s.resonance), filter_env: r(s.envAmount), detune_cents: r(s.detune, 1), wobble_rate_hz: r(s.lfoRate), wobble_depth: r(s.lfoDepth) },
      };
    }
    const q = c.params;
    return {
      ...base, kind: `sampled instrument (${c.instrumentId})`, preset: c.presetName,
      envelope: { attack_s: r(q.attack, 3), decay_s: r(q.decay ?? 1, 3), sustain: r(q.sustain ?? 1), release_s: r(q.release, 3) },
      tone: { tone_hz: Math.round(q.tone) },
    };
  });
  return {
    tempo_bpm: p.tempo,
    time_signature: `${p.timeSignature.numerator}/${p.timeSignature.denominator}`,
    key: p.key.scale === 'chromatic' ? 'none' : `${['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][p.key.root]} ${p.key.scale}`,
    master: { volume_db: db(p.master.volume), limiter: p.master.limiter },
    shared_effects: { reverb_decay_s: p.fx.reverb.decay, delay: p.fx.delay },
    current_pattern: pat.name,
    channels,
  };
}

/** A readable name for what the assistant is focused on. */
export function focusName(p: Project, target: string | null, soundName: SoundName = () => undefined): string {
  if (!target) return 'Whole song';
  const pad = padOfKey(target);
  if (pad !== null) {
    const d = p.channels.find((c) => c.kind === 'drums');
    const id = d?.kind === 'drums' ? d.pads[pad]?.soundId : undefined;
    return (id && soundName(id)) ?? `Drum sound ${pad + 1}`;
  }
  return findChannel(p, target)?.name ?? 'Whole song';
}
