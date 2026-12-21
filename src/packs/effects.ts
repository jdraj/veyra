import type { EffectType } from '../project/effects';

/**
 * The effects pack: ready-made effect chains. Adding one puts its effects at
 * the end of a channel's chain, where every knob can still be changed.
 */
export interface FxPreset {
  id: string;
  name: string;
  category: 'Echo' | 'Space' | 'Character' | 'Movement' | 'Fix';
  effects: { type: EffectType; params?: Record<string, number> }[];
}

// Delay times: 0 1/16, 1 1/8t, 2 1/8, 3 1/8d, 4 1/4, 5 1/4d, 6 1/2.
export const FX_PRESETS: FxPreset[] = [
  { id: 'slapback', name: 'Slapback', category: 'Echo', effects: [{ type: 'delay', params: { time: 0, feedback: 0.1, mix: 0.25, tone: 6000 } }] },
  { id: 'dotted-echo', name: 'Dotted Echo', category: 'Echo', effects: [{ type: 'delay', params: { time: 3, feedback: 0.45, mix: 0.3, tone: 4500 } }] },
  { id: 'ping-pong', name: 'Ping-Pong', category: 'Echo', effects: [{ type: 'delay', params: { time: 2, feedback: 0.5, mix: 0.3, tone: 5000, pingpong: 1 } }] },
  { id: 'dub-delay', name: 'Dub Delay', category: 'Echo', effects: [{ type: 'delay', params: { time: 4, feedback: 0.7, mix: 0.35, tone: 1800 } }] },
  { id: 'lead-echo', name: 'Lead Echo + Hall', category: 'Echo', effects: [
    { type: 'delay', params: { time: 3, feedback: 0.35, mix: 0.25, tone: 4000, pingpong: 1 } },
    { type: 'reverb', params: { size: 3, lowcut: 300, mix: 0.25 } },
  ] },
  { id: 'small-room', name: 'Small Room', category: 'Space', effects: [{ type: 'reverb', params: { size: 0.8, lowcut: 250, mix: 0.2 } }] },
  { id: 'big-hall', name: 'Big Hall', category: 'Space', effects: [{ type: 'reverb', params: { size: 3.5, lowcut: 200, mix: 0.35 } }] },
  { id: 'huge-ambience', name: 'Huge Ambience', category: 'Space', effects: [{ type: 'reverb', params: { size: 8, lowcut: 400, mix: 0.5 } }] },
  { id: 'warm-drive', name: 'Warm Drive', category: 'Character', effects: [{ type: 'distortion', params: { drive: 0.3, tone: 5000, mix: 1 } }] },
  { id: 'fuzz', name: 'Fuzz', category: 'Character', effects: [{ type: 'distortion', params: { drive: 0.9, tone: 3500, mix: 1 } }] },
  { id: 'dirty-808', name: 'Dirty 808', category: 'Character', effects: [{ type: 'distortion', params: { drive: 0.55, tone: 2500, mix: 0.7 } }] },
  { id: 'lofi-tape', name: 'Lo-fi Tape', category: 'Character', effects: [
    { type: 'lofi', params: { bits: 10, tone: 3500, mix: 1 } },
    { type: 'chorus', params: { rate: 0.3, depth: 0.35, mix: 0.4 } },
  ] },
  { id: 'telephone', name: 'Telephone', category: 'Character', effects: [
    { type: 'filter', params: { mode: 2, cutoff: 1500, resonance: 1.5 } },
    { type: 'distortion', params: { drive: 0.25, tone: 4000, mix: 1 } },
  ] },
  { id: 'wide-chorus', name: 'Wide Chorus', category: 'Movement', effects: [{ type: 'chorus', params: { rate: 0.7, depth: 0.6, mix: 0.5 } }] },
  { id: 'slow-phaser', name: 'Slow Phaser', category: 'Movement', effects: [{ type: 'phaser', params: { rate: 0.25, depth: 0.8, feedback: 0.5, mix: 0.5 } }] },
  { id: 'tremolo', name: 'Tremolo', category: 'Movement', effects: [{ type: 'tremolo', params: { rate: 6, depth: 0.6 } }] },
  { id: 'wobble', name: 'Wobble Bass', category: 'Movement', effects: [{ type: 'filter', params: { mode: 0, cutoff: 600, resonance: 6, lfoRate: 2, lfoDepth: 0.8 } }] },
  { id: 'underwater', name: 'Underwater', category: 'Fix', effects: [{ type: 'filter', params: { mode: 0, cutoff: 500, resonance: 3 } }] },
  { id: 'thin-out', name: 'Thin Out (high-pass)', category: 'Fix', effects: [{ type: 'filter', params: { mode: 1, cutoff: 250, resonance: 0.7 } }] },
];
