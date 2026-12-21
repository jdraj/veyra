import { setSession } from '../state';
import { PianoRoll } from './PianoRoll';
import { FloatWindow } from '../components/FloatWindow';
import { ChannelPicker, useTargetName } from '../components/ChannelPicker';

/**
 * The piano roll as a floating window, like FL Studio's: open it from the
 * toolbar (or by double-clicking a channel) and it edits the selected
 * channel. Drag the title bar to move it; drag the bottom-right corner to resize.
 */
export function PianoRollWindow() {
  const name = useTargetName();
  return (
    <FloatWindow
      store="veyra.pianoWindow.v1"
      defaultBox={() => ({ x: 140, y: 110, w: Math.min(1000, window.innerWidth - 200), h: Math.min(520, window.innerHeight - 200) })}
      label="Piano roll"
      icon="piano"
      onClose={() => setSession({ pianoOpen: false })}
      onKeyDown={(e) => { if (e.key === 'Escape' && !(e.target as HTMLElement).closest('.roll-scroll')) setSession({ pianoOpen: false }); }}
      testId="piano-window"
      title={<>
        <ChannelPicker title="Which channel's notes you are editing. Your keyboard plays it too." drumsLabel="Drum sounds (play them at any pitch)" />
        <span className="float-sub">{name}</span>
      </>}
    >
      <PianoRoll />
    </FloatWindow>
  );
}
