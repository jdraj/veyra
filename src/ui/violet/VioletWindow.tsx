import { useCallback, useRef, useState } from 'react';
import type { EngineEvent } from '../../engine/engine';
import { isInstrument, type VioletChannel } from '../../project/model';
import { defaultViolet, formatViolet, VIOLET_KNOB_PAGE, VIOLET_NAME, VIOLET_SPECS, type VioletKey } from '../../project/violet';
import { cleanName, PRESET_CATEGORIES, userPresetId } from '../../packs/userPresets';
import type { VioletPreset } from '../../packs/types';
import { VIOLET_PRESETS } from '../../packs/violet';
import { addChannel, loadVioletPreset, selectChannel } from '../channels';
import { FloatWindow } from '../components/FloatWindow';
import { Knob } from '../components/Knob';
import { useFrame } from '../components/useFrame';
import { OctaveKeys } from '../instruments/InstrumentsPanel';
import { saveMyViolet, useMyPresets } from '../myPresets';
import { engine, history, midi, setSession, toast, update, useActiveKey, useEngineEvent, useMidiVersion, useProject } from '../state';

/**
 * Violet's window: every knob of the synth on one page, laid out in the order
 * the sound flows. Knobs work while notes play. It follows the selected
 * channel when that is a Violet, and otherwise stays on the last one shown.
 */
export function VioletWindow() {
  const project = useProject();
  const key = useActiveKey();
  const last = useRef('');
  const all = project.channels.filter((c): c is VioletChannel => c.kind === 'violet');
  const ch = all.find((c) => c.id === key) ?? all.find((c) => c.id === last.current) ?? all[0];
  if (ch) last.current = ch.id;
  const close = () => setSession({ violetOpen: false });

  return (
    <FloatWindow
      store="veyra.violetWindow.v1"
      defaultBox={() => ({ x: Math.max(20, (window.innerWidth - 880) / 2), y: 70, w: 880, h: 510 })}
      minW={720}
      minH={380}
      label={VIOLET_NAME}
      icon="violet"
      onClose={close}
      onKeyDown={(e) => { if (e.key === 'Escape' && !(e.target as HTMLElement).closest('select,input')) close(); }}
      testId="violet-window"
      title={ch && <Header ch={ch} all={all} />}
    >
      {ch
        // Using the window selects its channel, so your keyboard and the MPK's knobs follow it.
        ? <div className="violet" onPointerDownCapture={() => selectChannel(ch.id)}><Panel ch={ch} /></div>
        : (
          <div className="shaper-empty violet-empty">
            <button className="btn" onClick={() => addChannel({ kind: 'violet' })}>Add a Violet channel</button>
          </div>
        )}
    </FloatWindow>
  );
}

function Header({ ch, all }: { ch: VioletChannel; all: VioletChannel[] }) {
  const mine = useMyPresets().violets;
  const [saving, setSaving] = useState<string | null>(null);
  const list: VioletPreset[] = [...PRESET_CATEGORIES.flatMap((c) => VIOLET_PRESETS.filter((p) => p.category === c)), ...mine];
  const at = list.findIndex((p) => p.name === ch.presetName);
  const load = (p: VioletPreset | undefined) => { if (p) { selectChannel(ch.id); loadVioletPreset(p); } };
  const step = (by: number) => load(list[at < 0 ? (by > 0 ? 0 : list.length - 1) : (at + by + list.length) % list.length]);
  const save = () => {
    const name = cleanName(saving, '');
    if (!name) return;
    if (VIOLET_PRESETS.some((p) => p.name.toLowerCase() === name.toLowerCase())) { toast(`${name} is one of Violet's own sounds. Pick another name.`, 'error'); return; }
    const c = history.get().channels.find((x) => x.id === ch.id);
    if (c?.kind !== 'violet') return;
    const category = list[at]?.category ?? 'Lead';
    saveMyViolet({ id: userPresetId('violet'), name, category, params: { ...c.violet }, reverb: c.sends.reverb });
    update('Name sound', (p) => { const x = p.channels.find((y) => y.id === ch.id); if (x?.kind === 'violet') x.presetName = name; });
    toast(`Saved ${name} to My presets`);
    setSaving(null);
  };
  return (
    <>
      {all.length > 1 && (
        <select aria-label="Violet channel" value={ch.id} onChange={(e) => selectChannel(e.target.value)} title="Which Violet channel you are editing">
          {all.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      )}
      <span className="violet-presets">
        <button className="btn small" aria-label="Previous sound" title="Previous sound" onClick={() => step(-1)}>‹</button>
        <select aria-label="Sound" value={at < 0 ? '' : list[at].id} onChange={(e) => load(list.find((p) => p.id === e.target.value))} data-testid="violet-preset">
          {at < 0 && <option value="">{ch.presetName ?? 'Starting sound'}</option>}
          {PRESET_CATEGORIES.map((c) => (
            <optgroup key={c} label={c}>{VIOLET_PRESETS.filter((p) => p.category === c).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
          ))}
          {mine.length > 0 && <optgroup label="My presets">{mine.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}
        </select>
        <button className="btn small" aria-label="Next sound" title="Next sound" onClick={() => step(1)}>›</button>
      </span>
      {saving === null ? (
        <>
          <button className="btn small" onClick={() => setSaving('')} title="Save this sound to My presets, for every project" data-testid="violet-save">Save sound</button>
          <button className="btn small" title="Put every knob back to the starting sound" onClick={() => update('Reset Violet', (p) => {
            const c = p.channels.find((x) => x.id === ch.id);
            if (c?.kind === 'violet') { c.violet = defaultViolet(); delete c.presetName; }
          })}>Reset</button>
        </>
      ) : (
        <span className="save-preset">
          <input autoFocus value={saving} maxLength={40} placeholder="Name this sound" aria-label="Sound name" data-testid="violet-save-name"
            onChange={(e) => setSaving(e.target.value)}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') save(); if (e.key === 'Escape') setSaving(null); }} />
          <button className="btn small on" onClick={save} disabled={!saving.trim()}>Save</button>
          <button className="btn small" onClick={() => setSaving(null)}>Cancel</button>
        </span>
      )}
    </>
  );
}

function Panel({ ch }: { ch: VioletChannel }) {
  useMidiVersion();
  const selected = useActiveKey() === ch.id;
  // Show which hardware knob turns what, when a controller with known knobs is plugged in.
  const device = [...midi.devices.values()].find((d) => d.connected && d.profile.defaultMappings.length);
  const tagFor = (k: VioletKey) => {
    if (!device || !selected) return undefined;
    return midi.mappings.defaults(device.profile, midi.knobPage()).find((m) => m.target === `violet:${ch.id}.${k}`)?.label;
  };
  const knob = (k: VioletKey, label: string, size?: number) => <Knob target={`violet:${ch.id}.${k}`} label={label} size={size} tag={VIOLET_KNOB_PAGE.includes(k) ? tagFor(k) : undefined} />;
  const v = ch.violet;
  /** Width only shapes the Pulse wave, so it steps back for the others. */
  const width = (k: 'aWidth' | 'bWidth', wave: number) => <span className={VIOLET_SPECS.aWave.choices![wave] === 'Pulse' ? undefined : 'violet-idle'}>{knob(k, 'Width')}</span>;
  return (
    <>
      <div className="violet-row">
        <Section title="Osc A" head={<Choice ch={ch} k="aWave" />}>
          {knob('aOct', 'Octave')}{width('aWidth', v.aWave)}
        </Section>
        <Section title="Osc B" head={<><Choice ch={ch} k="bWave" /><Switch ch={ch} k="sync" label="Sync" /></>}>
          {knob('bSemi', 'Tune')}{knob('bFine', 'Fine')}{width('bWidth', v.bWave)}
        </Section>
        <Section title="Mix" grow>
          {knob('aLevel', 'Osc A')}{knob('bLevel', 'Osc B')}{knob('sub', 'Sub')}{knob('noise', 'Noise')}{knob('ring', 'Ring')}{knob('fm', 'FM')}
        </Section>
      </div>
      <div className="violet-row">
        <Section title="Filter" head={<Choice ch={ch} k="fType" />} grow>
          {knob('cutoff', 'Cutoff', 52)}{knob('reso', 'Reso')}{knob('fEnv', 'Env')}{knob('drive', 'Drive')}{knob('fKey', 'Key')}
        </Section>
        <Section title="Filter envelope" grow>
          {knob('fA', 'Attack')}{knob('fD', 'Decay')}{knob('fS', 'Sustain')}{knob('fR', 'Release')}
        </Section>
        <Section title="Volume envelope" grow>
          {knob('ampA', 'Attack')}{knob('ampD', 'Decay')}{knob('ampS', 'Sustain')}{knob('ampR', 'Release')}
        </Section>
      </div>
      <div className="violet-row">
        <Section title="LFO" head={<><Pick ch={ch} k="lfoShape" /><Pick ch={ch} k="lfoSync" /></>} grow>
          {v.lfoSync === 0 ? knob('lfoRate', 'Rate') : <div className="violet-synced">{formatViolet('lfoSync', v.lfoSync)}<small>synced</small></div>}
          {knob('lfoCutoff', 'Filter')}{knob('lfoPitch', 'Pitch')}{knob('lfoWidth', 'Width')}{knob('lfoAmp', 'Volume')}
        </Section>
        <Section title="Unison" grow>
          {knob('uniVoices', 'Voices')}{knob('uniDetune', 'Detune')}{knob('uniWidth', 'Spread')}
        </Section>
        <Section title="Voice" head={<Choice ch={ch} k="mode" />}>
          {knob('glide', 'Glide')}{knob('level', 'Level')}
        </Section>
      </div>
      <div className="violet-row violet-play">
        <Keys />
        <Scope id={ch.id} />
      </div>
    </>
  );
}

function Section({ title, head, grow, children }: { title: string; head?: React.ReactNode; grow?: boolean; children: React.ReactNode }) {
  return (
    <section className={`violet-sec${grow ? ' grow' : ''}`} aria-label={title}>
      <header><h3>{title}</h3>{head}</header>
      <div className="violet-knobs">{children}</div>
    </section>
  );
}

function setChoice(id: string, k: VioletKey, value: number): void {
  update(`Change Violet ${VIOLET_SPECS[k].label.toLowerCase()}`, (p) => {
    const c = p.channels.find((x) => x.id === id);
    if (c?.kind === 'violet') c.violet[k] = value;
  });
}

type ChoiceProps = { ch: VioletChannel; k: VioletKey };

function Choice({ ch, k }: ChoiceProps) {
  const spec = VIOLET_SPECS[k];
  return (
    <div className="seg" role="group" aria-label={spec.label} title={spec.hint}>
      {spec.choices!.map((c, i) => <button key={c} className={ch.violet[k] === i ? 'on' : ''} aria-pressed={ch.violet[k] === i} onClick={() => setChoice(ch.id, k, i)}>{c}</button>)}
    </div>
  );
}

function Switch({ ch, k, label }: ChoiceProps & { label: string }) {
  const on = ch.violet[k] === 1;
  return <button className={`btn small${on ? ' on' : ''}`} aria-pressed={on} title={VIOLET_SPECS[k].hint} onClick={() => setChoice(ch.id, k, on ? 0 : 1)}>{label}</button>;
}

function Pick({ ch, k }: ChoiceProps) {
  const spec = VIOLET_SPECS[k];
  return (
    <select className="violet-pick" aria-label={spec.label} title={spec.hint} value={ch.violet[k]} onChange={(e) => setChoice(ch.id, k, Number(e.target.value))}>
      {spec.choices!.map((c, i) => <option key={c} value={i}>{c}</option>)}
    </select>
  );
}

function Keys() {
  const project = useProject();
  const key = useActiveKey();
  const [octave, setOctave] = useState(3);
  const [active, setActive] = useState<number[]>([]);
  const onEvent = useCallback((e: EngineEvent) => { if (e.type === 'notes') setActive(e.notes); }, []);
  useEngineEvent(onEvent);
  const mine = project.channels.some((c) => c.id === key && isInstrument(c) && c.kind === 'violet');
  return <OctaveKeys octave={octave} setOctave={setOctave} active={mine ? active : []} octaves={3} />;
}

/** The sound's waveform as it plays, held still by starting at a rising zero crossing. */
function Scope({ id }: { id: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const data = useRef(new Float32Array(2048));
  const flat = useRef(false);
  useFrame(() => {
    const c = canvas.current;
    if (!c || !engine) return;
    const w = c.clientWidth, h = c.clientHeight, dpr = window.devicePixelRatio || 1;
    const resized = c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr);
    if (resized) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const d = data.current;
    if (!engine.waveform(id, d)) return;
    let peak = 0;
    for (const x of d) peak = Math.max(peak, Math.abs(x));
    const quiet = peak < 0.0005;
    if (quiet && flat.current && !resized) return; // nothing to redraw
    flat.current = quiet;
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const span = 1024;
    let from = 0;
    for (let i = 1; i < d.length - span; i++) if (d[i - 1] <= 0 && d[i] > 0) { from = i; break; }
    const scale = (h / 2 - 4) / Math.max(0.15, peak);
    g.strokeStyle = getComputedStyle(c).color;
    g.lineWidth = 1.5;
    g.beginPath();
    for (let x = 0; x <= w; x++) {
      const y = h / 2 - (quiet ? 0 : d[from + Math.floor((x / w) * (span - 1))] * scale);
      if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
  });
  return <canvas ref={canvas} className="violet-scope" aria-label="Waveform" />;
}
