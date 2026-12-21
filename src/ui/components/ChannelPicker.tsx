import { isInstrument, padOfKey } from '../../project/model';
import { selectChannel } from '../channels';
import { kit, useActiveKey, useProject } from '../state';

/**
 * The channel a floating window works on: any instrument channel, or one
 * drum sound. Changing it selects that channel everywhere (your keyboard
 * plays it too).
 */
export function ChannelPicker({ title, drumsLabel }: { title: string; drumsLabel: string }) {
  const project = useProject();
  const key = useActiveKey();
  const drums = project.channels.find((c) => c.kind === 'drums');
  const instruments = project.channels.filter(isInstrument);
  return (
    <select aria-label="Channel" value={key} onChange={(e) => selectChannel(e.target.value)} title={title}>
      <optgroup label="Instruments">
        {instruments.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </optgroup>
      {drums?.kind === 'drums' && (
        <optgroup label={drumsLabel}>
          {drums.pads.map((pd, i) => <option key={i} value={`drums:${i}`}>{i + 1}. {kit?.sounds.get(pd.soundId)?.name ?? 'Missing'}</option>)}
        </optgroup>
      )}
    </select>
  );
}

/** A readable name for the selected channel or drum sound. */
export function useTargetName(): string {
  const project = useProject();
  const key = useActiveKey();
  const pad = padOfKey(key);
  const drums = project.channels.find((c) => c.kind === 'drums');
  return pad !== null
    ? `${kit?.sounds.get(drums?.kind === 'drums' ? drums.pads[pad].soundId : '')?.name ?? `Pad ${pad + 1}`} (drum pad ${pad + 1})`
    : project.channels.find((c) => c.id === key)?.name ?? '';
}
