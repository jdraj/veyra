import type { VioletParams } from '../../../project/violet';

/**
 * Violet's sound: plain number crunching with no Web Audio in it, so the same
 * code runs on the audio thread and in the unit tests.
 *
 * Per note: two oscillators (band-limited, so high notes don't alias) times up
 * to seven unison copies, a sub and noise, then drive, a resonant filter with
 * its own envelope, and a volume envelope. Every setting is read again each 16
 * samples (a third of a millisecond), so every knob changes notes that are
 * already sounding, envelopes included.
 *
 * IMPORTANT: this function is turned into text and run on the audio thread
 * (see violet.ts), so it must not use anything from outside its own body.
 */

export interface VioletCore {
  setParams(patch: Partial<VioletParams>): void;
  setTempo(bpm: number): void;
  setBend(semitones: number): void;
  setMod(amount: number): void;
  /** Start and end times are in samples on the audio clock; a time already past means now. */
  noteOn(id: number, note: number, velocity: number, frame: number, scheduled: boolean): void;
  noteOff(id: number, frame: number): void;
  /** Fade out and forget every note, or only the sequencer's. */
  silence(scheduledOnly: boolean): void;
  process(left: Float32Array, right: Float32Array, frame: number): void;
  readonly voiceCount: number;
}

export function createVioletCore(sampleRate: number, initial: VioletParams): VioletCore {
  const BLOCK = 16;
  const MAX_VOICES = 16;
  const MAX_UNISON = 7;
  const TAU = Math.PI * 2;
  /** Beats per LFO cycle for each sync choice after "Free". */
  const SYNC_BEATS = [0, 4, 2, 1, 0.5, 1 / 3, 0.25];

  type Key = keyof VioletParams;
  /** Settings that glide to a new value over a few milliseconds, so turning a knob never clicks or steps. */
  const SMOOTH: Key[] = ['aWidth', 'bSemi', 'bFine', 'bWidth', 'aLevel', 'bLevel', 'sub', 'noise', 'ring', 'fm', 'uniDetune', 'uniWidth', 'cutoff', 'reso', 'drive', 'fEnv', 'fKey', 'lfoPitch', 'lfoCutoff', 'lfoWidth', 'lfoAmp', 'level'];
  const goal: VioletParams = { ...initial, cutoff: Math.log2(initial.cutoff) }; // cutoff is kept in octaves
  const now: VioletParams = { ...goal };

  interface Voice {
    id: number; note: number; vel: number; scheduled: boolean; age: number;
    pitch: number; target: number; glide: number;
    amp: number; ampStage: number; fil: number; filStage: number; // stages: 0 attack, 1 decay and sustain, 2 release
    killed: boolean; gain: number;
    phA: Float64Array; phB: Float64Array; fixA: Float64Array; fixB: Float64Array; phSub: number;
    flt: Float64Array;
  }
  interface Event { frame: number; on: boolean; id: number; note: number; vel: number; scheduled: boolean }

  let voices: Voice[] = [];
  let queue: Event[] = [];
  /** Keys held in mono and legato, oldest first; letting go of the last returns to the one before. */
  let held: Event[] = [];
  let lastNote = -1;
  let ages = 0;
  let tempo = 120;
  let bend = 0, bendNow = 0, mod = 0, modNow = 0;
  let lfoPhase = 0, lfoValue = 0, lfoRandom = 0.3;
  let seed = 22222;
  const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x3fffffff - 1; };
  const ratio = new Float64Array(MAX_UNISON), panL = new Float64Array(MAX_UNISON), panR = new Float64Array(MAX_UNISON);

  // ---------- oscillators ----------

  const naive = (p: number, wave: number, width: number): number => {
    if (wave === 0) return 2 * p - 1;
    if (wave === 1) return (p < width ? 0.7 : -0.7) - 0.7 * (2 * width - 1);
    if (wave === 2) return p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
    return Math.sin(TAU * p);
  };

  /** Where in the current sample the last osc() call wrapped round (0..1), or -1. Drives osc sync. */
  let wrappedAt = -1;
  let fixNow = 0, fixNext = 0;
  /** Round off a jump of `height` that falls `d` of the way to the next sample (polyBLEP), which removes most aliasing. */
  const jump = (height: number, d: number): void => {
    fixNow += height * 0.5 * (1 - d) * (1 - d);
    fixNext -= height * 0.5 * d * d;
  };

  const osc = (ph: Float64Array, fix: Float64Array, u: number, inc: number, wave: number, width: number, resetAt: number): number => {
    const p = ph[u];
    fixNow = fix[u]; fixNext = 0;
    wrappedAt = -1;
    const end = p + inc * (resetAt >= 0 ? resetAt : 1);
    if (inc > 0) {
      if (end >= 1) {
        wrappedAt = (1 - p) / inc;
        if (wave === 0) jump(-2, wrappedAt);
        else if (wave === 1) jump(1.4, wrappedAt);
      }
      if (wave === 1) {
        if (p < width && end >= width) jump(-1.4, (width - p) / inc);
        if (end >= 1 + width) jump(-1.4, (1 + width - p) / inc);
      }
    }
    let next = end;
    if (resetAt >= 0) {
      jump(naive(0, wave, width) - naive(end - Math.floor(end), wave, width), resetAt);
      next = inc * (1 - resetAt);
    }
    ph[u] = next - Math.floor(next);
    fix[u] = fixNext;
    return naive(p, wave, width) + fixNow;
  };

  // ---------- notes ----------

  const release = (v: Voice): void => { v.ampStage = 2; v.filStage = 2; };
  const slideTo = (v: Voice, note: number): void => {
    v.note = note;
    v.target = note;
    v.glide = goal.glide > 0.001 ? (note - v.pitch) / (goal.glide * sampleRate) : 0;
    if (!v.glide) v.pitch = note;
  };

  const startVoice = (e: Event): void => {
    const alive = voices.filter((v) => !v.killed);
    if (alive.length >= MAX_VOICES) {
      // Out of voices: fade the quietest one that has been let go, or else the oldest.
      const free = alive.filter((v) => v.ampStage === 2).sort((a, b) => a.amp - b.amp)[0];
      (free ?? alive.sort((a, b) => a.age - b.age)[0]).killed = true;
    }
    const v: Voice = {
      id: e.id, note: e.note, vel: e.vel, scheduled: e.scheduled, age: ages++,
      pitch: goal.glide > 0.001 && lastNote >= 0 ? lastNote : e.note, target: e.note, glide: 0,
      amp: 0, ampStage: 0, fil: 0, filStage: 0, killed: false, gain: 0,
      phA: new Float64Array(MAX_UNISON), phB: new Float64Array(MAX_UNISON), fixA: new Float64Array(MAX_UNISON), fixB: new Float64Array(MAX_UNISON), phSub: 0,
      flt: new Float64Array(8),
    };
    // The first copy always starts at the same point, for an even punch; the others are scattered.
    for (let u = 1; u < MAX_UNISON; u++) { v.phA[u] = (random() + 1) / 2 % 1; v.phB[u] = (random() + 1) / 2 % 1; }
    slideTo(v, e.note);
    voices.push(v);
  };

  const handle = (e: Event): void => {
    if (e.on) {
      if (goal.mode === 0) startVoice(e);
      else {
        const v = voices.find((x) => !x.killed);
        const overlapping = held.length > 0;
        held.push(e);
        if (!v) startVoice(e);
        else {
          v.id = e.id; v.scheduled = e.scheduled; v.vel = e.vel;
          slideTo(v, e.note);
          if (goal.mode === 1 || !overlapping || v.ampStage === 2) { v.ampStage = 0; v.filStage = 0; }
        }
      }
      lastNote = e.note;
      return;
    }
    if (goal.mode !== 0) {
      held = held.filter((h) => h.id !== e.id);
      const back = held[held.length - 1];
      const v = voices.find((x) => x.id === e.id && !x.killed);
      if (v && back) { v.id = back.id; v.scheduled = back.scheduled; slideTo(v, back.note); lastNote = back.note; return; }
    }
    for (const v of voices) if (v.id === e.id) release(v);
  };

  // ---------- one short block ----------

  const smoothing = (n: number) => 1 - Math.exp(-n / (0.008 * sampleRate));
  const smoothBlock = smoothing(BLOCK);

  /** Move an envelope on by n samples. The knobs are read here, so they act mid-note. */
  const envelope = (value: number, stage: number, a: number, d: number, s: number, r: number, n: number): number => {
    if (stage === 0) return Math.min(1, value + n / (Math.max(0.001, a) * sampleRate));
    const [to, time] = stage === 1 ? [s, d] : [0, r];
    return to + (value - to) * Math.exp(-n / ((time / 4) * sampleRate));
  };

  const renderVoice = (v: Voice, L: Float32Array, R: Float32Array, from: number, n: number, uni: number): void => {
    if (v.glide) {
      v.pitch += v.glide * n;
      if ((v.glide > 0) === (v.pitch >= v.target)) { v.pitch = v.target; v.glide = 0; }
    }
    v.amp = envelope(v.amp, v.ampStage, goal.ampA, goal.ampD, goal.ampS, goal.ampR, n);
    v.fil = envelope(v.fil, v.filStage, goal.fA, goal.fD, goal.fS, goal.fR, n);
    if (v.ampStage === 0 && v.amp >= 1) v.ampStage = 1;
    if (v.filStage === 0 && v.fil >= 1) v.filStage = 1;

    // One note at a time leaves room to be louder than a chord's worth of voices.
    const loud = v.killed ? 0 : (goal.mode === 0 ? 0.2 : 0.32) * Math.pow(v.vel, 1.2) * v.amp * (1 - now.lfoAmp * (0.5 - 0.5 * lfoValue));
    const gain0 = v.gain, gainStep = v.killed ? -v.gain / (0.004 * sampleRate) : (loud - v.gain) / n;

    const pitch = v.pitch + bendNow + lfoValue * now.lfoPitch * now.lfoPitch * 12;
    const hz = (note: number) => Math.min(0.45, (440 * Math.pow(2, (note - 69) / 12)) / sampleRate);
    const incA = hz(pitch + goal.aOct * 12), incB = hz(pitch + now.bSemi + now.bFine / 100), incSub = incA / 2;
    const widthA = Math.min(0.96, Math.max(0.04, now.aWidth + lfoValue * now.lfoWidth * 0.45));
    const widthB = Math.min(0.96, Math.max(0.04, now.bWidth + lfoValue * now.lfoWidth * 0.45));
    const fm = now.fm * now.fm * 8, sync = goal.sync === 1, { aWave, bWave } = goal;
    const stereo = uni > 1 && now.uniWidth > 0.001;

    // The filter for this block. Envelope up to 7 octaves, LFO up to 3 each way, joystick up to 4.
    const octaves = now.cutoff + now.fEnv * 7 * v.fil * (0.5 + 0.5 * v.vel) + lfoValue * now.lfoCutoff * 3 + modNow * 4 + (now.fKey * (v.pitch - 60)) / 12;
    const fc = Math.min(sampleRate * 0.45, 20000, Math.max(20, Math.pow(2, octaves)));
    const g = Math.tan((Math.PI * fc) / sampleRate);
    const type = goal.fType;
    const k1 = type === 0 ? 1.848 : 1.414 * Math.pow(0.06, now.reso);
    const k2 = 0.765 * Math.pow(0.1, now.reso);
    const a1 = 1 / (1 + g * (g + k1)), a2 = g * a1, a3 = g * a2;
    const b1 = 1 / (1 + g * (g + k2)), b2 = g * b1, b3 = g * b2;
    const trim = type === 2 ? Math.sqrt(k1) : 1 - 0.35 * now.reso;
    const f = v.flt;
    const filter = (x: number, o: number): number => {
      const d3 = x - f[o + 1];
      const band = a1 * f[o] + a2 * d3, low = f[o + 1] + a2 * f[o] + a3 * d3;
      f[o] = 2 * band - f[o]; f[o + 1] = 2 * low - f[o + 1];
      if (type === 1) return low;
      if (type === 2) return band;
      if (type === 3) return x - k1 * band - low;
      const e3 = low - f[o + 3];
      const band2 = b1 * f[o + 2] + b2 * e3, low2 = f[o + 3] + b2 * f[o + 2] + b3 * e3;
      f[o + 2] = 2 * band2 - f[o + 2]; f[o + 3] = 2 * low2 - f[o + 3];
      return low2;
    };
    const push = 1 + now.drive * now.drive * 14, pushTrim = 1 / Math.sqrt(push), driven = Math.min(1, now.drive * 4);
    const shape = (x: number) => (driven > 0 ? x + driven * (Math.tanh(x * push) * pushTrim * 1.3 - x) : x);
    const spread = 1 / Math.sqrt(uni);

    for (let i = 0; i < n; i++) {
      let l = 0, r = 0;
      for (let u = 0; u < uni; u++) {
        const ia = incA * ratio[u];
        const phase = v.phA[u];
        const a = osc(v.phA, v.fixA, u, ia, aWave, widthA, -1);
        const reset = sync ? wrappedAt : -1;
        const ib = incB * ratio[u] + (fm > 0 ? ia * fm * Math.sin(TAU * phase) : 0);
        const b = osc(v.phB, v.fixB, u, Math.max(-0.45, Math.min(0.45, ib)), bWave, widthB, reset);
        const x = a * now.aLevel + b * now.bLevel + a * b * now.ring;
        l += x * panL[u]; r += x * panR[u];
      }
      v.phSub += incSub;
      if (v.phSub >= 1) v.phSub -= 1;
      const both = (now.sub > 0 ? Math.sin(TAU * v.phSub) * now.sub : 0) + (now.noise > 0 ? random() * now.noise * 1.4 : 0);
      const amp = Math.max(0, gain0 + gainStep * (i + 1));
      l = filter(shape(l * spread + both), 0) * trim * amp;
      r = stereo ? filter(shape(r * spread + both), 4) * trim * amp : l;
      L[from + i] += l; R[from + i] += r;
    }
    // If the sound turns stereo mid-note, the right side carries on from the left's filter.
    if (!stereo) { f[4] = f[0]; f[5] = f[1]; f[6] = f[2]; f[7] = f[3]; }
    v.gain = Math.max(0, gain0 + gainStep * n);
  };

  const renderBlock = (L: Float32Array, R: Float32Array, from: number, n: number): void => {
    const c = n === BLOCK ? smoothBlock : smoothing(n);
    for (const k of SMOOTH) now[k] += (goal[k] - now[k]) * c;
    bendNow += (bend - bendNow) * c;
    modNow += (mod - modNow) * c;

    const beats = SYNC_BEATS[goal.lfoSync];
    lfoPhase += (n / sampleRate) * (beats ? tempo / 60 / beats : goal.lfoRate);
    if (lfoPhase >= 1) { lfoPhase -= Math.floor(lfoPhase); lfoRandom = random(); }
    const wave = goal.lfoShape;
    const raw = wave === 0 ? Math.sin(TAU * lfoPhase)
      : wave === 1 ? 1 - 4 * Math.abs(((lfoPhase + 0.25) % 1) - 0.5)
        : wave === 2 ? 1 - 2 * lfoPhase
          : wave === 3 ? (lfoPhase < 0.5 ? 1 : -1) : lfoRandom;
    // Rounded a touch so square, saw and random don't click.
    lfoValue += (raw - lfoValue) * (1 - Math.exp(-n / (0.0015 * sampleRate)));

    const uni = goal.uniVoices;
    for (let u = 0; u < uni; u++) {
      const at = uni === 1 ? 0 : (2 * u) / (uni - 1) - 1; // -1..1 across the copies
      ratio[u] = Math.pow(2, (at * now.uniDetune) / 2 / 1200);
      const angle = (at * now.uniWidth + 1) * Math.PI / 4;
      panL[u] = Math.cos(angle) * Math.SQRT2; panR[u] = Math.sin(angle) * Math.SQRT2;
    }
    for (const v of voices) renderVoice(v, L, R, from, n, uni);
    if (voices.some((v) => v.gain < 1e-5 && (v.killed || v.ampStage === 2))) {
      voices = voices.filter((v) => !(v.gain < 1e-5 && (v.killed || v.ampStage === 2)));
    }
    const level = now.level;
    // Straight through up to 0.8, then rounded off, so a big resonant chord can't blow up.
    const guard = (x: number) => { const y = Math.abs(x); return y <= 0.8 ? x : Math.sign(x) * (0.8 + 0.6 * Math.tanh((y - 0.8) / 0.6)); };
    for (let i = from; i < from + n; i++) { L[i] = guard(L[i] * level * 1.4); R[i] = guard(R[i] * level * 1.4); }
  };

  const enqueue = (e: Event): void => {
    // Kept in time order; events at the same time stay in the order they came.
    let i = queue.length;
    while (i > 0 && queue[i - 1].frame > e.frame) i--;
    queue.splice(i, 0, e);
  };

  return {
    setParams(patch) {
      const mode = goal.mode;
      Object.assign(goal, patch);
      if (patch.cutoff !== undefined) goal.cutoff = Math.log2(patch.cutoff);
      if (goal.mode !== mode) { held = []; voices.forEach(release); }
    },
    setTempo(bpm) { tempo = bpm; },
    setBend(semitones) { bend = semitones; },
    setMod(amount) { mod = amount; },
    noteOn(id, note, vel, frame, scheduled) { enqueue({ frame, on: true, id, note, vel: Math.min(1, Math.max(0.05, vel)), scheduled }); },
    noteOff(id, frame) { enqueue({ frame, on: false, id, note: 0, vel: 0, scheduled: false }); },
    silence(scheduledOnly) {
      const gone = (x: { scheduled: boolean }) => !scheduledOnly || x.scheduled;
      const dropped = new Set(queue.filter((e) => e.on && gone(e)).map((e) => e.id));
      queue = queue.filter((e) => !dropped.has(e.id));
      held = held.filter((h) => !gone(h));
      for (const v of voices) if (gone(v)) v.killed = true;
    },
    process(left, right, frame) {
      const n = left.length;
      left.fill(0); right.fill(0);
      for (let i = 0; i < n;) {
        while (queue.length && queue[0].frame <= frame + i) handle(queue.shift()!);
        const len = Math.min(BLOCK, n - i, queue.length ? Math.max(1, queue[0].frame - frame - i) : BLOCK);
        renderBlock(left, right, i, len);
        i += len;
      }
    },
    get voiceCount() { return voices.length; },
  };
}
