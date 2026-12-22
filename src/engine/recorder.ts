/**
 * Audio input: a microphone (or any input device) for recording. It gives a
 * level meter, optional monitoring (hear yourself through an audio channel,
 * effects included), and captures the raw samples while recording, each
 * chunk stamped with the audio-clock frame it was captured at so takes can be
 * lined up with the music exactly.
 */

// Runs on the audio thread: copies each block of input (mixed to mono) to the main thread while recording.
const WORKLET = `
class VeyraCapture extends AudioWorkletProcessor {
  constructor() { super(); this.on = false; this.port.onmessage = (e) => { this.on = e.data === 'start'; if (!this.on) this.port.postMessage({ done: true }); }; }
  process(inputs) {
    const ins = inputs[0];
    if (this.on && ins && ins.length) {
      const n = ins[0].length, out = new Float32Array(n);
      for (const ch of ins) for (let i = 0; i < n; i++) out[i] += ch[i] / ins.length;
      this.port.postMessage({ frame: currentFrame, data: out }, [out.buffer]);
    }
    return true;
  }
}
registerProcessor('veyra-capture', VeyraCapture);
`;

export interface InputDevice { id: string; label: string }

export interface Take {
  /** Mono samples at the context's sample rate. */
  data: Float32Array;
  sampleRate: number;
  /** Audio-clock time (seconds) of the first sample. */
  startTime: number;
}

export class AudioInput {
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private node: AudioWorkletNode | null = null;
  private readonly analyser: AnalyserNode;
  private readonly monitor: GainNode;
  private readonly meterBuf: Float32Array<ArrayBuffer>;
  private chunks: Float32Array[] = [];
  private firstFrame = -1;
  private ready: Promise<void> | null = null;
  private stopping: (() => void) | null = null;
  deviceId = '';

  constructor(private readonly ctx: AudioContext) {
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.meterBuf = new Float32Array(this.analyser.fftSize);
    this.monitor = ctx.createGain();
    this.monitor.gain.value = 0;
  }

  get isOpen(): boolean { return !!this.stream; }

  /** The input devices (names show once the microphone has been allowed). */
  static async devices(): Promise<InputDevice[]> {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'audioinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Input ${i + 1}` }));
  }

  /** Open a device (empty = the system default). Processing that would colour a recording is switched off. */
  async open(deviceId = ''): Promise<void> {
    this.close();
    this.deviceId = deviceId;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.source.connect(this.analyser);
    this.source.connect(this.monitor);
    this.ready ??= this.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' })));
    await this.ready;
    this.node = new AudioWorkletNode(this.ctx, 'veyra-capture', { numberOfInputs: 1, numberOfOutputs: 0 });
    this.source.connect(this.node);
    this.node.port.onmessage = (e: MessageEvent<{ frame?: number; data?: Float32Array; done?: boolean }>) => {
      if (e.data.done) { this.stopping?.(); this.stopping = null; return; }
      if (!e.data.data) return;
      if (this.firstFrame < 0) this.firstFrame = e.data.frame ?? 0;
      this.chunks.push(e.data.data);
    };
  }

  close(): void {
    this.node?.disconnect();
    this.source?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = this.source = this.node = null;
  }

  /** How late the input reaches Veyra, as the device reports it (seconds; 0 if unknown). */
  get inputLatency(): number {
    const s = this.stream?.getAudioTracks()[0]?.getSettings() as (MediaTrackSettings & { latency?: number }) | undefined;
    return typeof s?.latency === 'number' && Number.isFinite(s.latency) ? s.latency : 0;
  }

  /** Peak level of the input right now, 0..1. */
  level(): number {
    if (!this.stream) return 0;
    this.analyser.getFloatTimeDomainData(this.meterBuf);
    let m = 0;
    for (const v of this.meterBuf) m = Math.max(m, Math.abs(v));
    return m;
  }

  /** Hear the input through `into` (an audio channel's strip), or not. */
  setMonitor(into: AudioNode | null): void {
    this.monitor.disconnect();
    if (into) this.monitor.connect(into);
    this.monitor.gain.setTargetAtTime(into ? 1 : 0, this.ctx.currentTime, 0.01);
  }

  start(): void {
    this.chunks = [];
    this.firstFrame = -1;
    this.node?.port.postMessage('start');
  }

  /** Stop capturing and hand back what was recorded (null if nothing arrived). */
  async stop(): Promise<Take | null> {
    if (!this.node) return null;
    await new Promise<void>((resolve) => {
      this.stopping = resolve;
      this.node!.port.postMessage('stop');
      setTimeout(resolve, 500);
    });
    const total = this.chunks.reduce((n, c) => n + c.length, 0);
    if (!total || this.firstFrame < 0) return null;
    const data = new Float32Array(total);
    let at = 0;
    for (const c of this.chunks) { data.set(c, at); at += c.length; }
    this.chunks = [];
    return { data, sampleRate: this.ctx.sampleRate, startTime: this.firstFrame / this.ctx.sampleRate };
  }
}
