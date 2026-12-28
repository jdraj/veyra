import { useCallback, useRef, useState } from 'react';
import type { EngineEvent } from '../../engine/engine';
import { noteName } from '../../midi/messages';
import { isInstrument, type Channel, type DrumChannel, type InstrumentChannel, type OscWave, type SampledChannel, type SynthChannel, type VioletChannel } from '../../project/model';
import { ALL_INSTRUMENTS, instrumentInfo } from '../../engine/instruments/recorded';
import { openViolet, selectChannel } from '../channels';
import { Knob } from '../components/Knob';
import { Meter } from '../components/Meter';
import { engine, hitPad, kit, noteOffLive, noteOnLive, update, useActiveKey, useEngineEvent, useProject } from '../state';
import { openPadMenu, usePadDrop } from '../actions';
import { useLibrary } from '../library';
import { openShaper } from '../shaper/SoundShaper';
import { Glyph } from '../components/icons';

export function InstrumentsPanel() {
  const project = useProject();
  const key = useActiveKey();
  const drums = project.channels.find((c): c is DrumChannel => c.kind === 'drums');
  const instruments = project.channels.filter(isInstrument);
  // The selected channel's settings; with a drum pad selected, the first instrument.
  const sel = instruments.find((c) => c.id === key) ?? instruments[0];
  return (
    <div className="instruments">
      {drums && <DrumCard ch={drums} />}
      {sel?.kind === 'synth' && <SynthCard ch={sel} others={instruments} />}
      {sel?.kind === 'violet' && <VioletCard ch={sel} others={instruments} />}
      {sel?.kind === 'sampled' && <SampledCard ch={sel} others={instruments} />}
      {!sel && (
        <section className="card empty-card">
          <p className="hint">No instrument channels. Add one from the channel rack, or drag a preset in from the browser.</p>
        </section>
      )}
    </div>
  );
}

/** Pick which instrument channel the card shows (and your keyboard plays). */
function ChannelPicker({ ch, others }: { ch: InstrumentChannel; others: InstrumentChannel[] }) {
  if (others.length < 2) return <span className="name">{ch.name}</span>;
  return (
    <select className="name-select" aria-label="Instrument channel" value={ch.id} onChange={(e) => selectChannel(e.target.value)}>
      {others.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>
  );
}

/** The knobs you reach for most; the rest are in Violet's window. */
function VioletCard({ ch, others }: { ch: VioletChannel; others: InstrumentChannel[] }) {
  const [octave, setOctave] = useState(4);
  const [active, setActive] = useState<number[]>([]);
  const onEvent = useCallback((e: EngineEvent) => { if (e.type === 'notes') setActive(e.notes); }, []);
  useEngineEvent(onEvent);
  return (
    <section className="card" aria-label="Violet">
      <div className="card-head">
        <ChannelPicker ch={ch} others={others} />
        <span className="sub">{ch.presetName ?? 'Violet'}</span>
        <div className="tools">
          <button className="btn small" onClick={() => openViolet(ch.id)} title="Violet (F10): every knob of this synth">
            <Glyph name="violet" size={12} /> All knobs
          </button>
          <button className="btn small" onClick={() => openShaper()} title="Sound shaper (F8): drag the envelope and EQ, add effects">
            <Glyph name="shaper" size={12} /> Shape
          </button>
        </div>
      </div>
      <div className="row" style={{ gap: 16, alignItems: 'flex-start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="row" style={{ gap: 2 }}>
            <Knob target={`violet:${ch.id}.cutoff`} label="Cutoff" />
            <Knob target={`violet:${ch.id}.reso`} label="Reso" />
            <Knob target={`violet:${ch.id}.fEnv`} label="Env amt" />
            <Knob target={`violet:${ch.id}.lfoCutoff`} label="Wobble" />
            <Knob target={`violet:${ch.id}.ampA`} label="Attack" />
            <Knob target={`violet:${ch.id}.ampR`} label="Release" />
            <Knob target={`violet:${ch.id}.uniDetune`} label="Detune" />
            <Knob target={`violet:${ch.id}.fm`} label="FM" />
          </div>
          <OctaveKeys octave={octave} setOctave={setOctave} active={active} />
        </div>
        <ChannelControls ch={ch} />
      </div>
    </section>
  );
}

function SampledCard({ ch, others }: { ch: SampledChannel; others: InstrumentChannel[] }) {
  const [octave, setOctave] = useState(() => { const i = instrumentInfo(ch.instrumentId); return i.high <= 66 ? 2 : i.low > 64 ? 5 : 4; });
  const [active, setActive] = useState<number[]>([]);
  const onEvent = useCallback((e: EngineEvent) => { if (e.type === 'notes') setActive(e.notes); }, []);
  useEngineEvent(onEvent);
  const id = ch.id;
  return (
    <section className="card" aria-label="Instrument">
      <div className="card-head">
        <ChannelPicker ch={ch} others={others} />
        <span className="sub">{instrumentInfo(ch.instrumentId).name}</span>
        <div className="tools">
          <select
            aria-label="Instrument"
            value={ch.instrumentId}
            onChange={(e) => update('Change instrument', (p) => {
              const c = p.channels.find((x) => x.id === id);
              if (c?.kind === 'sampled') c.instrumentId = e.target.value;
            })}
          >
            {ALL_INSTRUMENTS.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <button className="btn small" onClick={() => openShaper()} title="Sound shaper (F8): drag the envelope and EQ, add effects">
            <Glyph name="shaper" size={12} /> Shape
          </button>
        </div>
      </div>
      <div className="row" style={{ gap: 16, alignItems: 'flex-start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="row" style={{ gap: 2 }}>
            <Knob target={`inst:${id}.attack`} label="Attack" />
            <Knob target={`inst:${id}.release`} label="Release" />
            <Knob target={`inst:${id}.tone`} label="Tone" />
          </div>
          <OctaveKeys octave={octave} setOctave={setOctave} active={active} />
        </div>
        <ChannelControls ch={ch} />
      </div>
    </section>
  );
}

export function OctaveKeys({ octave, setOctave, active, octaves = 2 }: { octave: number; setOctave: (f: (o: number) => number) => void; active: number[]; octaves?: number }) {
  return (
    <div className="row" style={{ alignItems: 'center', gap: 8 }}>
      <button className="btn small" onClick={() => setOctave((o) => Math.max(1, o - 1))} aria-label="Octave down">-</button>
      <span className="num" style={{ color: 'var(--text-3)', fontSize: 11, width: 52, textAlign: 'center' }}>{noteName(octave * 12 + 12)}</span>
      <button className="btn small" onClick={() => setOctave((o) => Math.min(7, o + 1))} aria-label="Octave up">+</button>
      <Keyboard first={octave * 12 + 12} octaves={octaves} active={active} />
    </div>
  );
}

function ChannelControls({ ch }: { ch: Channel }) {
  const toggle = (key: 'mute' | 'solo') =>
    update(`${ch.name} ${key}`, (p) => {
      const c = p.channels.find((x) => x.id === ch.id);
      if (c) c[key] = !c[key];
    });
  return (
    <div className="row channel-controls">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <Knob target={`channel:${ch.id}.volume`} label="Volume" />
        <Knob target={`channel:${ch.id}.pan`} label="Pan" />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <button className={`btn small${ch.mute ? ' on' : ''}`} aria-pressed={ch.mute} title="Mute" onClick={() => toggle('mute')}>M</button>
        <button className={`btn small${ch.solo ? ' on' : ''}`} aria-pressed={ch.solo} title="Solo" onClick={() => toggle('solo')}>S</button>
      </div>
      <Meter read={() => engine?.meters().channels[ch.id] ?? 0} width={6} height={124} />
    </div>
  );
}

// MPK mini layout: pads 5-8 on top, 1-4 below.
const BANK_LAYOUT = [4, 5, 6, 7, 0, 1, 2, 3];

function DrumCard({ ch }: { ch: DrumChannel }) {
  const [hits, setHits] = useState<Record<number, number>>({});
  const timers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const onEvent = useCallback((e: EngineEvent) => {
    if (e.type !== 'pad') return;
    setHits((h) => ({ ...h, [e.pad]: (h[e.pad] ?? 0) + 1 }));
    clearTimeout(timers.current[e.pad]);
    timers.current[e.pad] = setTimeout(() => setHits((h) => { const n = { ...h }; delete n[e.pad]; return n; }), 120);
  }, []);
  useEngineEvent(onEvent);

  useLibrary();
  const pad = (i: number) => <PadButton key={i} i={i} ch={ch} hit={!!hits[i]} />;

  return (
    <section className="card" aria-label="Drums">
      <div className="card-head">
        <span className="name">{ch.name}</span>
        <span className="sub">{kit?.manifest.name ?? 'Loading kit'}</span>
      </div>
      <div className="row" style={{ gap: 16, alignItems: 'flex-start' }}>
        <div>
          <div className="bank-label">Bank A</div>
          <div className="pads">{BANK_LAYOUT.map((i) => pad(i))}</div>
        </div>
        <div>
          <div className="bank-label">Bank B</div>
          <div className="pads">{BANK_LAYOUT.map((i) => pad(i + 8))}</div>
        </div>
        <ChannelControls ch={ch} />
      </div>
    </section>
  );
}

function PadButton({ i, ch, hit }: { i: number; ch: DrumChannel; hit: boolean }) {
  const sound = kit?.sounds.get(ch.pads[i].soundId);
  const { over, props } = usePadDrop(i);
  return (
    <button
      className={`pad${hit ? ' hit' : ''}${over ? ' drop' : ''}${sound ? '' : ' missing'}`}
      data-testid={`pad-${i + 1}`}
      onContextMenu={(e) => openPadMenu(e, i)}
      {...props}
      onPointerDown={(e) => {
        // Lower on the pad = softer, like a real pad.
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const vel = 0.45 + 0.55 * (1 - (e.clientY - r.top) / r.height);
        hitPad(i, vel);
      }}
      title={`Pad ${i + 1}: ${sound?.name ?? 'missing sample'}. Click to play (higher = louder). Right-click or drop a sound to change it.`}
    >
      <span className="num">{i + 1}</span>
      <span>{sound?.name ?? 'Missing'}</span>
    </button>
  );
}

const WAVES: { id: OscWave; label: string }[] = [
  { id: 'sawtooth', label: 'Saw' }, { id: 'square', label: 'Square' }, { id: 'triangle', label: 'Tri' }, { id: 'sine', label: 'Sine' },
];

function SynthCard({ ch, others }: { ch: SynthChannel; others: InstrumentChannel[] }) {
  const [octave, setOctave] = useState(4);
  const [active, setActive] = useState<number[]>([]);
  const onEvent = useCallback((e: EngineEvent) => { if (e.type === 'notes') setActive(e.notes); }, []);
  useEngineEvent(onEvent);
  const id = ch.id;
  return (
    <section className="card" aria-label="Synth">
      <div className="card-head">
        <ChannelPicker ch={ch} others={others} />
        <span className="sub">{ch.presetName ?? 'Init'}</span>
        <div className="tools">
          <div className="seg" role="group" aria-label="Waveform">
            {WAVES.map((w) => (
              <button
                key={w.id}
                className={ch.synth.wave === w.id ? 'on' : ''}
                aria-pressed={ch.synth.wave === w.id}
                onClick={() => update('Change synth waveform', (p) => {
                  const c = p.channels.find((x) => x.id === id);
                  if (c?.kind === 'synth') c.synth.wave = w.id;
                })}
              >{w.label}</button>
            ))}
          </div>
          <button className="btn small" onClick={() => openShaper()} title="Sound shaper (F8): drag the envelope and EQ, add effects">
            <Glyph name="shaper" size={12} /> Shape
          </button>
        </div>
      </div>
      <div className="row" style={{ gap: 16, alignItems: 'flex-start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="row" style={{ gap: 2 }}>
            <Knob target={`synth:${id}.cutoff`} label="Cutoff" />
            <Knob target={`synth:${id}.resonance`} label="Reso" />
            <Knob target={`synth:${id}.envAmount`} label="Env amt" />
            <Knob target={`synth:${id}.detune`} label="Detune" />
            <Knob target={`synth:${id}.attack`} label="Attack" />
            <Knob target={`synth:${id}.decay`} label="Decay" />
            <Knob target={`synth:${id}.sustain`} label="Sustain" />
            <Knob target={`synth:${id}.release`} label="Release" />
            <Knob target={`synth:${id}.lfoRate`} label="LFO rate" />
            <Knob target={`synth:${id}.lfoDepth`} label="LFO amt" />
          </div>
          <OctaveKeys octave={octave} setOctave={setOctave} active={active} />
        </div>
        <ChannelControls ch={ch} />
      </div>
    </section>
  );
}

const BLACK = new Set([1, 3, 6, 8, 10]);

function Keyboard({ first, octaves, active }: { first: number; octaves: number; active: number[] }) {
  const down = useRef<number | null>(null);
  const notes = Array.from({ length: octaves * 12 + 1 }, (_, i) => first + i);
  const whites = notes.filter((n) => !BLACK.has(n % 12));
  const press = (n: number) => { down.current = n; noteOnLive(n, 0.8); };
  const release = () => { if (down.current !== null) noteOffLive(down.current); down.current = null; };
  const handlers = (n: number) => ({
    onPointerDown: (e: React.PointerEvent) => { (e.target as Element).releasePointerCapture?.(e.pointerId); press(n); },
    onPointerEnter: (e: React.PointerEvent) => { if (e.buttons === 1 && down.current !== n) { release(); press(n); } },
    onPointerUp: release,
    onPointerLeave: (e: React.PointerEvent) => { if (e.buttons === 1) release(); },
  });
  return (
    <div className="keys" aria-label="On-screen keyboard">
      {whites.map((n) => <div key={n} className={`key-white${active.includes(n) ? ' on' : ''}`} title={noteName(n)} {...handlers(n)} />)}
      {notes.filter((n) => BLACK.has(n % 12)).map((n) => {
        const whiteIndex = whites.filter((w) => w < n).length;
        return <div key={n} className={`key-black${active.includes(n) ? ' on' : ''}`} style={{ left: whiteIndex * 19 - 6 }} title={noteName(n)} {...handlers(n)} />;
      })}
    </div>
  );
}
