import { describeMessage, parseMidi, type MidiMessage } from './messages';
import { MappingStore } from './mappings';
import { profileFor } from './profiles';
import type { DeviceProfile, MidiAction } from './profiles/types';

/**
 * Finds MIDI devices, keeps the list current as they are plugged in or out,
 * and turns their messages into Veyra actions via device profiles, MIDI Learn
 * and learned mappings.
 */

export interface MidiDevice {
  id: string;
  name: string;
  manufacturer: string;
  connected: boolean;
  profile: DeviceProfile;
  lastActivity: number;
}

export type MidiStatus = 'starting' | 'ready' | 'unsupported' | 'denied' | 'error';

export interface MidiOutputs {
  /** A pad, key, bend or mod action, to be played immediately. */
  action(action: MidiAction, device: MidiDevice): void;
  /** A knob that is mapped to a control target, value 0..1. */
  control(target: string, value: number, device: MidiDevice): void;
  /** A controller was just bound with MIDI Learn. */
  learned?(target: string, device: MidiDevice, controller: number): void;
  /** A device was connected or disconnected. */
  deviceChange?(device: MidiDevice, connected: boolean): void;
}

export interface MidiOutputPort { id: string; name: string; connected: boolean }

export interface MonitorEntry { at: number; device: string; text: string }

export class MidiManager {
  status: MidiStatus = 'starting';
  devices = new Map<string, MidiDevice>();
  /** Ports Veyra can send to (for MIDI clock out). */
  outputs = new Map<string, MidiOutputPort>();
  readonly mappings: MappingStore;
  learnTarget: string | null = null;
  /** Targets for a controller's knobs while the selected channel has its own knob page (null = the profile's defaults). */
  knobPage: () => readonly string[] | null = () => null;
  errorMessage = '';
  monitor: MonitorEntry[] = [];
  private access: MIDIAccess | null = null;
  private initializing = false;
  private listeners = new Set<() => void>();
  private version = 0;

  constructor(private readonly out: MidiOutputs, mappings?: MappingStore) {
    this.mappings = mappings ?? new MappingStore();
  }

  async init(nav: Navigator = navigator): Promise<void> {
    if (this.access || this.initializing) return;
    this.initializing = true;
    if (!('requestMIDIAccess' in nav)) {
      this.setStatus('unsupported');
      return;
    }
    try {
      this.access = await nav.requestMIDIAccess({ sysex: false });
    } catch (err) {
      const name = (err as { name?: string })?.name;
      this.errorMessage = err instanceof Error ? err.message : String(err);
      this.setStatus(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'error');
      return;
    }
    this.access.onstatechange = (e) => {
      const port = (e as MIDIConnectionEvent).port;
      if (port?.type === 'input') this.syncInputs(true);
      else if (port?.type === 'output') this.syncOutputs();
    };
    this.syncInputs(false);
    this.syncOutputs();
    this.setStatus('ready');
  }

  /** Arm MIDI Learn: the next knob moved on any device is bound to `target`. */
  startLearn(target: string): void {
    this.learnTarget = target;
    this.bump();
  }

  cancelLearn(): void {
    this.learnTarget = null;
    this.bump();
  }

  /** Feed a raw message (used by the Web MIDI callback and by tests). */
  handle(deviceId: string, data: ArrayLike<number>): void {
    const device = this.devices.get(deviceId);
    if (!device) return;
    const msg = parseMidi(data);
    if (msg.type === 'clock' || msg.type === 'activesensing') return;
    device.lastActivity = performance.now();
    this.log(device, msg);

    if (this.learnTarget && msg.type === 'cc') {
      const target = this.learnTarget;
      this.mappings.learn({ deviceName: device.name, channel: msg.channel, controller: msg.controller, target });
      this.learnTarget = null;
      this.out.learned?.(target, device, msg.controller);
      this.out.control(target, msg.value / 127, device);
      this.bump();
      return;
    }

    const action = device.profile.route(msg);
    if (!action) return;
    if (action.kind === 'cc') {
      const target = this.mappings.resolve(device.name, device.profile, action.channel, action.controller, this.knobPage());
      if (target) this.out.control(target, action.value / 127, device);
      return;
    }
    this.out.action(action, device);
  }

  /**
   * Send bytes to the output called `name`. `timestamp` is in
   * performance.now() milliseconds; the browser holds the message until then.
   * Returns false if there is no such connected output.
   */
  send(name: string, bytes: number[], timestamp?: number): boolean {
    if (!this.access) return false;
    let sent = false;
    this.access.outputs.forEach((o) => {
      if (sent || o.name !== name || o.state !== 'connected') return;
      try {
        o.send(bytes, timestamp);
        sent = true;
      } catch { /* port went away mid-send */ }
    });
    return sent;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get snapshot(): number {
    return this.version;
  }

  private syncInputs(notify: boolean): void {
    if (!this.access) return;
    const seen = new Set<string>();
    this.access.inputs.forEach((input) => {
      seen.add(input.id);
      const connected = input.state === 'connected';
      let dev = this.devices.get(input.id);
      if (!dev) {
        dev = {
          id: input.id,
          name: input.name ?? 'MIDI device',
          manufacturer: input.manufacturer ?? '',
          connected,
          profile: profileFor(input.name ?? ''),
          lastActivity: 0,
        };
        this.devices.set(input.id, dev);
        if (notify && connected) this.out.deviceChange?.(dev, true);
      } else if (dev.connected !== connected) {
        dev.connected = connected;
        if (notify) this.out.deviceChange?.(dev, connected);
      }
      if (connected) {
        const id = input.id;
        input.onmidimessage = (e) => { if (e.data) this.handle(id, e.data); };
      }
    });
    for (const [id, dev] of this.devices) {
      if (!seen.has(id) && dev.connected) {
        dev.connected = false;
        if (notify) this.out.deviceChange?.(dev, false);
      }
    }
    this.bump();
  }

  private syncOutputs(): void {
    if (!this.access) return;
    const next = new Map<string, MidiOutputPort>();
    this.access.outputs.forEach((o) => {
      next.set(o.id, { id: o.id, name: o.name ?? 'MIDI output', connected: o.state === 'connected' });
    });
    this.outputs = next;
    this.bump();
  }

  private log(device: MidiDevice, msg: MidiMessage): void {
    this.monitor.unshift({ at: Date.now(), device: device.name, text: describeMessage(msg) });
    if (this.monitor.length > 40) this.monitor.length = 40;
    this.bump();
  }

  private setStatus(s: MidiStatus): void {
    this.status = s;
    this.bump();
  }

  private bump(): void {
    this.version++;
    for (const fn of this.listeners) fn();
  }
}
