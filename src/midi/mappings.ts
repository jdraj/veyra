import type { DeviceProfile } from './profiles/types';

/**
 * Knob-to-control mappings. Learned mappings (from MIDI Learn) are personal
 * settings, stored on this computer and applied to every project. They take
 * priority over a device profile's defaults.
 */
export interface LearnedMapping {
  deviceName: string | null; // null = any device
  channel: number;
  controller: number;
  target: string;
}

const STORAGE_KEY = 'veyra.midi.mappings.v1';

export class MappingStore {
  private items: LearnedMapping[] = [];
  private listeners = new Set<() => void>();

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null) {
    try {
      const raw = this.storage?.getItem(STORAGE_KEY);
      if (raw) this.items = (JSON.parse(raw) as LearnedMapping[]).filter((m) => typeof m.controller === 'number' && typeof m.target === 'string');
    } catch {
      this.items = [];
    }
  }

  get all(): LearnedMapping[] {
    return this.items;
  }

  /** Bind a controller to a target. A controller drives one target, a target follows one controller. */
  learn(m: LearnedMapping): void {
    this.items = this.items.filter(
      (x) => x.target !== m.target && !(x.controller === m.controller && x.channel === m.channel && x.deviceName === m.deviceName),
    );
    this.items.push(m);
    this.save();
  }

  remove(target: string): void {
    this.items = this.items.filter((x) => x.target !== target);
    this.save();
  }

  clear(): void {
    this.items = [];
    this.save();
  }

  /** Which target does this knob drive? Learned mappings first, then the profile. */
  resolve(deviceName: string, profile: DeviceProfile, channel: number, controller: number): string | null {
    const learned = this.items.find((m) => m.controller === controller && m.channel === channel && (m.deviceName === null || m.deviceName === deviceName));
    if (learned) return learned.target;
    // A learned mapping that took over a target hides the profile default for it.
    const def = profile.defaultMappings.find((d) => d.controller === controller);
    if (def && !this.items.some((m) => m.target === def.target)) return def.target;
    return null;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private save(): void {
    try { this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.items)); } catch { /* storage full or blocked */ }
    for (const fn of this.listeners) fn();
  }
}
