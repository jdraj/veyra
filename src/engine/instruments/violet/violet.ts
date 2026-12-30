import { VIOLET_KEYS, type VioletParams } from '../../../project/violet';
import { createVioletCore } from './core';

/**
 * Violet as an instrument the engine can play. The sound is made on the audio
 * thread (core.ts, in an AudioWorklet); this class sends it notes and knob
 * changes. Loading the audio thread code takes a moment the first time, so
 * anything played before it is ready is kept and sent then.
 */

// The core travels as text, like the recorder's worklet, so it works the same in the browser, the desktop app and an export.
const WORKLET = `
const create = ${createVioletCore.toString()};
class VeyraViolet extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.core = create(sampleRate, options.processorOptions.params);
    this.endFrame = Infinity;
    this.port.onmessage = ({ data }) => {
      for (const [name, ...args] of data) {
        if (name === 'end') this.endFrame = args[0];
        else if (name === 'ping') this.port.postMessage(args[0]);
        else this.core[name](...args);
      }
    };
  }
  process(inputs, outputs) {
    const [left, right] = outputs[0];
    this.core.process(left, right, currentFrame);
    return currentFrame < this.endFrame;
  }
}
registerProcessor('veyra-violet', VeyraViolet);
`;

const loaded = new WeakMap<BaseAudioContext, Promise<void>>();

function loadWorklet(ctx: BaseAudioContext): Promise<void> {
  let p = loaded.get(ctx);
  if (!p) {
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
    p = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    loaded.set(ctx, p);
  }
  return p;
}

type Message = [name: string, ...args: unknown[]];

export class VioletSynth {
  /** Resolves when notes can sound. */
  readonly ready: Promise<void>;
  private params: VioletParams;
  private node: AudioWorkletNode | null = null;
  private waiting: Message[] = [];
  private nextId = 1;
  private readonly heldKeys = new Map<number, number>(); // note -> voice id, for keys you are holding
  private tempo = 0;
  private ended = false;

  constructor(private readonly ctx: BaseAudioContext, output: AudioNode, params: VioletParams) {
    this.params = { ...params };
    const first = { ...params };
    this.ready = loadWorklet(ctx).then(() => {
      if (this.ended) return;
      this.node = new AudioWorkletNode(ctx, 'veyra-violet', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { params: first } });
      this.node.connect(output);
      this.node.port.postMessage(this.waiting);
      this.waiting = [];
    });
    this.ready.catch((e) => console.error('Violet could not start', e));
  }

  private send(...m: Message[]): void {
    if (this.node) this.node.port.postMessage(m);
    else this.waiting.push(...m);
  }

  private frame(time: number): number {
    return Math.round(Math.max(time, this.ctx.currentTime) * this.ctx.sampleRate);
  }

  noteOn(note: number, velocity: number, time: number): void {
    const old = this.heldKeys.get(note);
    const id = this.nextId++;
    this.heldKeys.set(note, id);
    const at = this.frame(time);
    if (old !== undefined) this.send(['noteOff', old, at]);
    this.send(['noteOn', id, note, velocity, at, false]);
  }

  noteOff(note: number, time: number): void {
    const id = this.heldKeys.get(note);
    if (id === undefined) return;
    this.heldKeys.delete(note);
    this.send(['noteOff', id, this.frame(time)]);
  }

  /** Play a note from the sequencer with a known start and end. */
  playNote(note: number, velocity: number, start: number, end: number): void {
    const id = this.nextId++;
    const from = this.frame(start);
    this.send(['noteOn', id, note, velocity, from, true], ['noteOff', id, Math.max(from + 1, this.frame(end))]);
  }

  stopScheduled(): void { this.send(['silence', true]); }

  allNotesOff(): void {
    this.heldKeys.clear();
    this.send(['silence', false]);
  }

  /** -1..1 from the joystick or pitch wheel; +-2 semitones. */
  setPitchBend(value: number): void { this.send(['setBend', value * 2]); }

  /** 0..1 modulation (joystick up): opens the filter on top of the cutoff knob. */
  setModulation(value: number): void { this.send(['setMod', Math.min(1, Math.max(0, value))]); }

  /** Only what changed is sent, so this is cheap to call on every project change. */
  setParams(p: VioletParams, tempo: number): void {
    const patch: Partial<VioletParams> = {};
    for (const k of VIOLET_KEYS) if (p[k] !== this.params[k]) patch[k] = p[k];
    if (Object.keys(patch).length) {
      this.params = { ...p };
      this.send(['setParams', patch]);
    }
    if (tempo !== this.tempo) {
      this.tempo = tempo;
      this.send(['setTempo', tempo]);
    }
  }

  get activeNotes(): number[] { return [...this.heldKeys.keys()]; }

  /** Resolves once the audio thread has everything sent so far (an export must not start before that). */
  async flush(): Promise<void> {
    await this.ready;
    const node = this.node;
    if (!node) return;
    await new Promise<void>((done) => {
      const token = `flush-${this.nextId++}`;
      const on = (e: MessageEvent) => { if (e.data === token) { node.port.removeEventListener('message', on); done(); } };
      node.port.addEventListener('message', on);
      node.port.start();
      node.port.postMessage([['ping', token]]);
    });
  }

  /** Stop for good (channel deleted, or a preview that has finished) at time `at`. */
  dispose(at = this.ctx.currentTime): void {
    if (at <= this.ctx.currentTime) this.allNotesOff();
    const last = this.frame(at + 0.1);
    this.send(['end', last]);
    this.ended = !this.node && at <= this.ctx.currentTime;
    const node = this.node;
    if (node) setTimeout(() => node.disconnect(), Math.max(0, at - this.ctx.currentTime + 0.3) * 1000);
  }
}
