import { padUsed, type Channel, type DrumChannel, type Project } from './model';

/**
 * What you hear, given every mute and solo. A drum sound is a row in the
 * channel rack just like an instrument, so both can be muted or soloed: while
 * anything is soloed, only the soloed rows play.
 */

const drumsOf = (p: Project) => p.channels.find((c): c is DrumChannel => c.kind === 'drums');
const padSolo = (c: Channel) => c.kind === 'drums' && c.pads.some((x) => x.solo);

/** Whether any channel or drum sound is soloed. */
export function anySolo(p: Project): boolean {
  return p.channels.some((c) => c.solo || padSolo(c));
}

/** Whether a mixer channel is heard. The drum channel is, when one of its sounds is soloed. */
export function channelAudible(p: Project, c: Channel): boolean {
  return !c.mute && (!anySolo(p) || c.solo || padSolo(c));
}

/** Whether one drum sound is heard. Soloing a sound narrows a solo of the whole drum channel. */
export function padAudible(p: Project, pad: number): boolean {
  const d = drumsOf(p);
  const pd = d?.pads[pad];
  if (!d || !pd || pd.mute || !channelAudible(p, d)) return false;
  return padSolo(d) ? !!pd.solo : true;
}

function setPadMute(d: DrumChannel, pad: number, mute: boolean): void {
  if (mute) d.pads[pad].mute = true;
  else delete d.pads[pad].mute;
}

/** Turn one drum sound on or off. If the whole drum channel was muted in the mixer, only this sound comes back. */
export function togglePadMute(p: Project, pad: number): void {
  const d = drumsOf(p);
  if (!d?.pads[pad]) return;
  if (d.mute) {
    d.mute = false;
    d.pads.forEach((_, i) => setPadMute(d, i, i !== pad));
  } else setPadMute(d, pad, !d.pads[pad].mute);
}

/** Solo or unsolo one drum sound. Soloing also unmutes it: you asked to hear it. */
export function togglePadSolo(p: Project, pad: number): void {
  const d = drumsOf(p);
  if (!d?.pads[pad]) return;
  if (d.pads[pad].solo) { delete d.pads[pad].solo; return; }
  if (d.mute || d.pads[pad].mute) togglePadMute(p, pad);
  d.pads[pad].solo = true;
}

/** Solo or unsolo a channel. Soloing also unmutes it. */
export function toggleChannelSolo(p: Project, id: string): void {
  const c = p.channels.find((x) => x.id === id);
  if (!c) return;
  c.solo = !c.solo;
  if (c.solo) c.mute = false;
}

/** Whether everything in the rack plays: nothing muted and nothing soloed. */
export function allPlaying(p: Project): boolean {
  return !anySolo(p) && !p.channels.some((c) => (c.kind !== 'audio' && c.mute) || (c.kind === 'drums' && c.pads.some((x) => x.mute)));
}

/** Mute every row of the rack (recordings on the timeline have their own mutes). */
export function muteAll(p: Project): void {
  for (const c of p.channels) {
    if (c.kind === 'audio') continue;
    // Drum sounds are muted one by one, so each can be brought back on its own. Ones without a row are left alone.
    if (c.kind === 'drums') c.pads.forEach((x, i) => { if (!x.hidden || padUsed(p, i)) x.mute = true; });
    else c.mute = true;
  }
}

/** Bring every row back: no mutes and no solos. */
export function playAll(p: Project): void {
  for (const c of p.channels) {
    c.solo = false;
    if (c.kind !== 'audio') c.mute = false;
    if (c.kind === 'drums') for (const x of c.pads) { delete x.mute; delete x.solo; }
  }
}
