import { findChannel, padOfKey } from '../../project/model';
import { useState } from 'react';
import { effectsOf, eqOf, ownerChannelId, resetEq, setShape, shapeOf } from '../shaping';
import { engine, session, setSession, useActiveKey, useProject, useSession } from '../state';
import { FloatWindow } from '../components/FloatWindow';
import { ChannelPicker, useTargetName } from '../components/ChannelPicker';
import { EnvelopeGraph } from './EnvelopeGraph';
import { EqGraph } from './EqGraph';
import { EffectsRack } from './EffectsRack';
import { fmtDb, fmtHz, fmtTime } from './graph';
import { saveMyChain, saveMySynth } from '../myPresets';
import { cleanChain, cleanName, userPresetId } from '../../packs/userPresets';
import { history, toast } from '../state';

/**
 * The Sound shaper: a floating window for the selected channel or drum
 * sound, like the channel settings window in FL Studio. Three pages:
 * the envelope (drag its points), the EQ curve, and the effects chain.
 */

const TABS = [
  { id: 'envelope', label: 'Envelope' },
  { id: 'eq', label: 'EQ' },
  { id: 'effects', label: 'Effects' },
] as const;

export function openShaper(tab?: typeof session.shaperTab): void {
  setSession({ shaperOpen: true, ...(tab ? { shaperTab: tab } : {}) });
}

export function SoundShaper() {
  const project = useProject();
  const s = useSession();
  const target = useActiveKey();
  const name = useTargetName();
  const pad = padOfKey(target);
  const owner = ownerChannelId(target);
  const ownerName = findChannel(project, owner)?.name ?? owner;
  const [fxScope, setFxScope] = useState<'sound' | 'channel'>('sound');
  const fxOwner = pad !== null && fxScope === 'sound' ? target : owner;
  const fxCount = effectsOf(project, fxOwner).length;

  return (
    <FloatWindow
      store="veyra.shaperWindow.v1"
      defaultBox={() => ({ x: Math.max(20, window.innerWidth - 700), y: 90, w: 660, h: 500 })}
      minW={460}
      minH={340}
      label="Sound shaper"
      icon="shaper"
      onClose={() => setSession({ shaperOpen: false })}
      onKeyDown={(e) => { if (e.key === 'Escape' && !(e.target as HTMLElement).closest('select')) setSession({ shaperOpen: false }); }}
      testId="shaper-window"
      title={<>
        <ChannelPicker title="The channel or drum sound you are shaping" drumsLabel="Drum sounds" />
        <span className="float-sub">{name}</span>
      </>}
    >
      <div className="shaper">
        <div className="shaper-tabs" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={s.shaperTab === t.id}
              className={s.shaperTab === t.id ? 'on' : ''}
              onClick={() => setSession({ shaperTab: t.id })}
            >
              {t.label}{t.id === 'effects' && fxCount > 0 ? <span className="tab-count">{fxCount}</span> : null}
            </button>
          ))}
          <span className="shaper-note">
            {s.shaperTab === 'effects' && pad !== null && (
              <span className="fx-scope">
                Effects on
                <span className="seg" role="group" aria-label="Effects on">
                  <button className={fxScope === 'sound' ? 'on' : ''} aria-pressed={fxScope === 'sound'} onClick={() => setFxScope('sound')}>This sound</button>
                  <button className={fxScope === 'channel' ? 'on' : ''} aria-pressed={fxScope === 'channel'} onClick={() => setFxScope('channel')}>Whole {ownerName} channel</button>
                </span>
              </span>
            )}
            {s.shaperTab === 'eq' && pad !== null ? 'This drum sound\'s own EQ. The background shows the whole drum channel.' : ''}
          </span>
          <SavePreset target={target} fxOwner={fxOwner} tab={s.shaperTab} />
        </div>
        {s.shaperTab === 'envelope' && <EnvelopePage target={target} />}
        {s.shaperTab === 'eq' && <EqPage target={target} />}
        {s.shaperTab === 'effects' && <EffectsRack owner={fxOwner} />}
      </div>
    </FloatWindow>
  );
}

/**
 * Save what you're shaping as your own preset (My presets in the browser): a
 * synth channel's patch, or on the Effects page, the effect chain.
 */
function SavePreset({ target, fxOwner, tab }: { target: string; fxOwner: string; tab: string }) {
  const project = useProject();
  const [name, setName] = useState<string | null>(null);
  const ch = findChannel(project, target);
  const chain = tab === 'effects' ? effectsOf(project, fxOwner) : [];
  const kind = chain.length ? 'chain' : ch?.kind === 'synth' && tab !== 'effects' ? 'synth' : null;
  if (!kind) return null;
  const save = () => {
    const label = cleanName(name, '');
    if (!label) return;
    const p = history.get();
    const c = findChannel(p, target);
    if (kind === 'synth' && c?.kind === 'synth') {
      saveMySynth({ id: userPresetId('synth'), name: label, category: 'Lead', params: { ...c.synth }, reverb: c.sends.reverb });
    } else {
      saveMyChain({ id: userPresetId('chain'), name: label, category: 'Character', effects: cleanChain(effectsOf(p, fxOwner).map((e) => ({ type: e.type, params: e.params }))) });
    }
    toast(`Saved ${label} to My presets`);
    setName(null);
  };
  if (name === null) {
    return (
      <button className="btn small" data-testid="save-preset" onClick={() => setName(kind === 'synth' ? ch?.name ?? '' : '')}
        title={kind === 'synth' ? 'Save this synth sound as your own preset (My presets in the browser), for every project' : 'Save this effect chain as your own preset (My presets in the browser), for every project'}>
        {kind === 'synth' ? 'Save preset' : 'Save chain'}
      </button>
    );
  }
  return (
    <span className="save-preset">
      <input autoFocus value={name} maxLength={40} placeholder="Preset name" aria-label="Preset name" data-testid="save-preset-name"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') save(); if (e.key === 'Escape') setName(null); }} />
      <button className="btn small on" onClick={save} disabled={!name.trim()}>Save</button>
      <button className="btn small" onClick={() => setName(null)}>Cancel</button>
    </span>
  );
}

function EnvelopePage({ target }: { target: string }) {
  const project = useProject();
  const shape = shapeOf(project, target);
  const pad = padOfKey(target);
  if (!shape) return null;
  return (
    <>
      <EnvelopeGraph target={target} />
      <div className="shaper-readout">
        {shape.kind === 'adsr' ? (
          <>
            <span>Attack <b>{fmtTime(shape.attack)}</b></span>
            <span>Decay <b>{fmtTime(shape.decay)}</b></span>
            <span>Sustain <b>{Math.round(shape.sustain * 100)}%</b></span>
            <span>Release <b>{fmtTime(shape.release)}</b></span>
            <span className="hint-right">Drag the points. The dashed line is where you let go of the key.</span>
          </>
        ) : (
          <>
            <label className="check">
              <input type="checkbox" checked={shape.on} onChange={(e) => setShape(target, { on: e.target.checked })} />
              Shape this sound
            </label>
            {shape.on && <>
              <span>Attack <b>{fmtTime(shape.attack)}</b></span>
              <span>Hold <b>{fmtTime(shape.hold)}</b></span>
              <span>Decay <b>{fmtTime(shape.decay)}</b></span>
            </>}
            <label className="tune">
              Tune
              <input
                type="range" min={-24} max={24} step={1} value={shape.pitch}
                aria-label="Tune (semitones)"
                onChange={(e) => setShape(target, { pitch: Number(e.target.value) }, `tune-${target}`)}
                onPointerUp={() => { if (pad !== null && !engine?.isPlaying) engine?.previewPad(pad, 0.9); }}
              />
              <b>{shape.pitch > 0 ? '+' : ''}{shape.pitch} st</b>
            </label>
            <button className="btn small" onClick={() => pad !== null && engine?.previewPad(pad, 0.9)}>Play</button>
          </>
        )}
      </div>
    </>
  );
}

function EqPage({ target }: { target: string }) {
  const project = useProject();
  const eq = eqOf(project, target);
  return (
    <>
      <EqGraph target={target} />
      <div className="shaper-readout">
        <span>Low <b>{fmtHz(eq.lowFreq)} {fmtDb(eq.low)}</b></span>
        <span>Mid <b>{fmtHz(eq.midFreq)} {fmtDb(eq.mid)}</b> width {eq.midQ.toFixed(1)}</span>
        <span>High <b>{fmtHz(eq.highFreq)} {fmtDb(eq.high)}</b></span>
        <button className="btn small" onClick={() => resetEq(target)}>Flatten</button>
        <span className="hint-right">Drag points. Scroll on Mid to change its width. Double-click to flatten one.</span>
      </div>
    </>
  );
}
