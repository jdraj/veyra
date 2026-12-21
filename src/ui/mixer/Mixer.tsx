import { useRef } from 'react';
import { DELAY_DIVISIONS, padNoteKey, padOfKey, type Channel, type DelayDivision } from '../../project/model';
import { EFFECT_SPECS } from '../../project/effects';
import { useDropTarget } from '../components/drag';
import { addFxPreset } from '../shaping';
import { getTarget } from '../../project/targets';
import { Fader } from '../components/Fader';
import { Knob } from '../components/Knob';
import { Meter } from '../components/Meter';
import { useFrame } from '../components/useFrame';
import { engine, session, setSession, update, useProject } from '../state';

/**
 * The mixer: one strip per channel (EQ, compressor, sends, pan, fader, meter),
 * the two shared effects, and the master with its limiter.
 */
export function Mixer() {
  const project = useProject();
  return (
    <div className="mixer" data-testid="mixer">
      {project.channels.map((ch) => <Strip key={ch.id} ch={ch} />)}
      <div className="mix-sep" />
      <section className="strip fx" aria-label="Reverb">
        <div className="strip-name">Reverb</div>
        <div className="strip-group">
          <Knob target="fx.reverb.decay" label="Decay" />
        </div>
        <p className="strip-note">Turn up a channel's Reverb send to use it.</p>
      </section>
      <section className="strip fx" aria-label="Delay">
        <div className="strip-name">Delay</div>
        <div className="strip-group">
          <div className="field">
            <label>Time</label>
            <select
              aria-label="Delay time"
              value={project.fx.delay.division}
              onChange={(e) => update('Change delay time', (p) => { p.fx.delay.division = e.target.value as DelayDivision; })}
              title="Delay time, in step with the tempo (d = dotted, t = triplet)"
            >
              {DELAY_DIVISIONS.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
          <Knob target="fx.delay.feedback" label="Feedback" />
          <Knob target="fx.delay.tone" label="Tone" />
        </div>
        <p className="strip-note">Repeats follow the tempo.</p>
      </section>
      <div className="mix-sep" />
      <section className="strip master" aria-label="Master">
        <div className="strip-name">Master</div>
        <button
          className={`btn small${project.master.limiter ? ' on' : ''}`}
          aria-pressed={project.master.limiter}
          onClick={() => update(project.master.limiter ? 'Limiter off' : 'Limiter on', (p) => { p.master.limiter = !p.master.limiter; })}
          title="Rounds off peaks above -2.5 dB so the mix and your exports never clip (ceiling -0.3 dB). Adds no delay."
          data-testid="limiter"
        >Limiter</button>
        <div className="strip-bottom">
          <Fader target="master.volume" height={170} />
          <Meter read={() => engine?.meters().master ?? 0} width={8} height={170} />
        </div>
        <div className="strip-value">{getTarget('master.volume')!.format(project)}</div>
      </section>
    </div>
  );
}

function Strip({ ch }: { ch: Channel }) {
  const project = useProject();
  const id = ch.id;
  const gr = useRef<HTMLSpanElement>(null);
  useFrame(() => {
    if (gr.current) gr.current.textContent = ch.comp.on ? `-${(engine?.compression()[id] ?? 0).toFixed(1)} dB` : '';
  });
  const set = (label: string, fn: (c: Channel) => void) => update(label, (p) => {
    const c = p.channels.find((x) => x.id === id);
    if (c) fn(c);
  });
  const drop = useDropTarget((p) => p.kind === 'fx-preset', (p) => { if (p.kind === 'fx-preset') { addFxPreset(id, p.preset); showFx(); } });
  const showFx = () => {
    const key = id === 'drums' ? (padOfKey(session.selectedChannel) !== null ? session.selectedChannel : padNoteKey(0)) : id;
    setSession({ selectedChannel: key, shaperOpen: true, shaperTab: 'effects' });
  };
  return (
    <section className={`strip${drop.over ? ' drop' : ''}`} aria-label={`${ch.name} channel`} {...drop.props}>
      <div className="strip-name">{ch.name}</div>
      <div className="strip-body">
        <div className="strip-knobs">
          <div className="strip-label">EQ</div>
          <div className="strip-group grid2">
            <Knob target={`channel:${id}.eqHigh`} label="High" size={26} />
            <Knob target={`channel:${id}.eqMid`} label="Mid" size={26} />
            <Knob target={`channel:${id}.eqLow`} label="Low" size={26} />
            <Knob target={`channel:${id}.eqMidFreq`} label="Mid freq" size={26} />
          </div>
          <div className="strip-label">
            <button
              className={`btn small${ch.comp.on ? ' on' : ''}`}
              aria-pressed={ch.comp.on}
              onClick={() => set(ch.comp.on ? `${ch.name} compressor off` : `${ch.name} compressor on`, (c) => { c.comp.on = !c.comp.on; })}
              data-testid={`comp-${id}`}
              title="Compressor: evens out the level. Threshold sets where it starts, ratio how hard it works"
            >Comp</button>
            <span ref={gr} className="gr" title="How much the compressor is turning it down" />
          </div>
          <div className="strip-group grid2">
            <Knob target={`channel:${id}.compThreshold`} label="Thresh" size={26} />
            <Knob target={`channel:${id}.compRatio`} label="Ratio" size={26} />
          </div>
          <div className="strip-label">
            <button
              className={`btn small fx-btn${ch.effects.length ? ' on' : ''}`}
              onClick={showFx}
              title={ch.effects.length ? `Effects: ${ch.effects.map((e) => EFFECT_SPECS[e.type].name).join(', ')}` : 'Add effects (echo, reverb, distortion...)'}
              data-testid={`fx-btn-${id}`}
            >FX{ch.effects.length ? ` ${ch.effects.length}` : ''}</button>
          </div>
          <div className="strip-label">Sends</div>
          <div className="strip-group grid2">
            <Knob target={`channel:${id}.sendReverb`} label="Reverb" size={26} />
            <Knob target={`channel:${id}.sendDelay`} label="Delay" size={26} />
          </div>
        </div>
        <div className="strip-out">
          <Knob target={`channel:${id}.pan`} label="Pan" size={26} />
          <div className="strip-bottom">
            <Fader target={`channel:${id}.volume`} height={120} />
            <Meter read={() => engine?.meters().channels[id] ?? 0} width={8} height={120} />
          </div>
          <div className="strip-value">{getTarget(`channel:${id}.volume`)!.format(project)}</div>
          <div className="row" style={{ gap: 4 }}>
            <button className={`btn small${ch.mute ? ' on' : ''}`} aria-pressed={ch.mute} title="Mute" onClick={() => set(`${ch.name} mute`, (c) => { c.mute = !c.mute; })}>M</button>
            <button className={`btn small${ch.solo ? ' on' : ''}`} aria-pressed={ch.solo} title="Solo" onClick={() => set(`${ch.name} solo`, (c) => { c.solo = !c.solo; })}>S</button>
          </div>
        </div>
      </div>
    </section>
  );
}
