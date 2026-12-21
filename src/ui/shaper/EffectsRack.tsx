import { EFFECT_SPECS, EFFECT_TYPES, MAX_EFFECTS, type Effect, type EffectType } from '../../project/effects';
import { FX_PRESETS } from '../../packs/effects';
import { addEffect, addFxPreset, clearEffects, effectsOf, moveEffect, ownerName, removeEffect, setEffectParam, toggleEffect } from '../shaping';
import { kit, useProject } from '../state';
import { Knob } from '../components/Knob';
import { Glyph } from '../components/icons';

/**
 * The effects on one channel or one drum sound (`owner`), in the order the
 * sound goes through them (top first). Add single effects, or ready-made
 * chains from the effects pack.
 */
const soundName = (id: string) => kit?.sounds.get(id)?.name;

export function EffectsRack({ owner }: { owner: string }) {
  const project = useProject();
  const effects = effectsOf(project, owner);
  const name = ownerName(project, owner, soundName);
  const channelId = owner;
  const full = effects.length >= MAX_EFFECTS;
  const categories = [...new Set(FX_PRESETS.map((p) => p.category))];

  return (
    <div className="fx-rack" data-testid="fx-rack">
      <div className="fx-chain">
        {effects.length === 0 && (
          <div className="fx-empty">
            No effects on {name} yet. Add one below, pick a ready-made chain from the effects pack, or drag one from the sidebar.
          </div>
        )}
        {effects.map((e, i) => (
          <FxSlot key={e.id} channelId={channelId} fx={e} first={i === 0} last={i === effects.length - 1} />
        ))}
      </div>
      <div className="fx-add">
        <div className="fx-add-row">
          <select
            aria-label="Add effect"
            value=""
            disabled={full}
            onChange={(e) => { if (e.target.value) addEffect(channelId, e.target.value as EffectType); }}
          >
            <option value="">+ Add effect…</option>
            {EFFECT_TYPES.map((t) => <option key={t} value={t}>{EFFECT_SPECS[t].name}</option>)}
          </select>
          {effects.length > 0 && <button className="btn small" onClick={() => clearEffects(channelId)}>Remove all</button>}
          <span className="fx-count">{effects.length} / {MAX_EFFECTS}</span>
        </div>
        <div className="fx-pack" aria-label="Effects pack">
          {categories.map((cat) => (
            <div key={cat} className="fx-pack-group">
              <span className="fx-pack-cat">{cat}</span>
              {FX_PRESETS.filter((p) => p.category === cat).map((p) => (
                <button
                  key={p.id}
                  className="chip"
                  disabled={full}
                  title={p.effects.map((x) => EFFECT_SPECS[x.type].name).join(' + ')}
                  onClick={() => addFxPreset(channelId, p, soundName)}
                >{p.name}</button>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function FxSlot({ channelId, fx, first, last }: { channelId: string; fx: Effect; first: boolean; last: boolean }) {
  const spec = EFFECT_SPECS[fx.type];
  return (
    <div className={`fx-slot${fx.on ? '' : ' off'}`} data-testid={`fx-${fx.type}`}>
      <div className="fx-slot-head">
        <button
          className={`fx-power${fx.on ? ' on' : ''}`}
          aria-pressed={fx.on}
          aria-label={`${spec.name} on`}
          title={fx.on ? 'On: click to bypass' : 'Bypassed: click to turn on'}
          onClick={() => toggleEffect(channelId, fx.id)}
        />
        <span className="fx-name" title={spec.blurb}>{spec.name}</span>
        <span className="fx-tools">
          <button className="icon-btn" aria-label="Move up" title="Earlier in the chain" disabled={first} onClick={() => moveEffect(channelId, fx.id, -1)}>▲</button>
          <button className="icon-btn" aria-label="Move down" title="Later in the chain" disabled={last} onClick={() => moveEffect(channelId, fx.id, 1)}>▼</button>
          <button className="icon-btn" aria-label={`Remove ${spec.name}`} title="Remove" onClick={() => removeEffect(channelId, fx.id)}><Glyph name="close" size={12} /></button>
        </span>
      </div>
      <div className="fx-params">
        {spec.params.map((p) => p.unit === 'choice' ? (
          <label key={p.key} className="fx-choice">
            <span>{p.label}</span>
            <select value={fx.params[p.key]} aria-label={`${spec.name} ${p.label}`} onChange={(e) => setEffectParam(channelId, fx.id, p.key, Number(e.target.value))}>
              {p.choices!.map((c, i) => <option key={c} value={p.min + i}>{c}</option>)}
            </select>
          </label>
        ) : (
          <Knob key={p.key} target={`fx:${channelId}.${fx.id}.${fx.type}.${p.key}`} label={p.label} size={32} />
        ))}
      </div>
    </div>
  );
}
