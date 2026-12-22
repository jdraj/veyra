import { useEffect, useRef, useState } from 'react';
import { secondsPerTick, snapSize, snapTick, ticksPerBar, ticksPerBeat, PPQ } from '../../engine/transport/timing';
import { allNotes, audioClipTicks, clipLength, laneAudible, patternTicks, stepTick, trackOf, type AudioClip, type Project, type TrackSettings } from '../../project/model';
import { addBeatSet, setPlayMode, deleteClip, importSamplesToTimeline, moveClip, placeAudioClip, placeClip, resizeClip, selectPattern } from '../actions';
import { useDropTarget } from '../components/drag';
import { addStarterSet } from '../channels';
import { useFrame } from '../components/useFrame';
import { armTrack, liveTake } from '../audioRecording';
import { engine, history, kit, session, setSession, update, useProject, useSession, useTransportPlaying } from '../state';

/**
 * The arrangement timeline, drawn on a canvas so it stays smooth with
 * thousands of clips later on. Phase 1: ruler, grid, playhead and loop region.
 *
 * - Click or drag the ruler to move the playhead.
 * - Drag in the loop strip to draw a loop; drag its edges or middle to adjust;
 *   double-click it to switch looping on or off.
 * - Scroll to move along the song; Ctrl+scroll to zoom.
 */

const RULER_H = 22;
const LOOP_H = 14;
const TOP = RULER_H + LOOP_H;
const EDGE_PX = 6;
const LANE_H = 40;
const LANES = 8;

const C = {
  bg: '#0f0f13', barAlt: '#121218', ruler: '#14141a', line: '#262631', beat: '#1a1a23', sub: '#15151c',
  text: '#6c6c7c', text2: '#a3a3b2', accent: '#8b5cf6', accentDim: 'rgba(139,92,246,0.16)', loopOff: '#2e2e3b', loopTint: 'rgba(139,92,246,0.05)',
};

type Drag =
  | { kind: 'scrub' }
  | { kind: 'loop-new'; anchor: number; key: string }
  | { kind: 'loop-start' | 'loop-end'; key: string }
  | { kind: 'loop-move'; grab: number; start: number; len: number; key: string }
  | { kind: 'clip'; id: string; grab: number; start: number; key: string; moved: boolean }
  | { kind: 'clip-resize'; id: string; start: number; key: string };

let gestureId = 0;

interface Hit { id: string; lane: number; start: number; end: number; patternId?: string; audio?: AudioClip }

/** A sample's loudness outline, worked out once per sound: the peak of every 5 ms. */
const peakCache = new Map<string, Float32Array>();
const PEAK_SECONDS = 0.005;
function peaksOf(soundId: string): Float32Array | null {
  const hit = peakCache.get(soundId);
  if (hit) return hit;
  const buf = kit?.sounds.get(soundId)?.buffer;
  if (!buf) return null;
  const per = Math.max(1, Math.round(buf.sampleRate * PEAK_SECONDS));
  const out = new Float32Array(Math.ceil(buf.length / per));
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); const k = (i / per) | 0; if (v > out[k]) out[k] = v; }
  }
  peakCache.set(soundId, out);
  return out;
}

export function Timeline() {
  const project = useProject();
  useSession(); // redraw the selection
  const playing = useTransportPlaying();
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef({ scroll: 0, pxPerTick: 120 / (PPQ * 4), w: 0, h: 0 });
  const drag = useRef<Drag | null>(null);
  const projRef = useRef(project);
  projRef.current = project;

  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => {
      view.current.w = el.clientWidth;
      view.current.h = el.clientHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const xToTick = (x: number) => Math.max(0, view.current.scroll + x / view.current.pxPerTick);
  const tickToX = (t: number) => (t - view.current.scroll) * view.current.pxPerTick;
  const laneAt = (y: number) => Math.floor((y - TOP) / LANE_H);
  /** The clip under the mouse: a pattern clip or a sample, whichever is on top. */
  const clipAt = (x: number, y: number): Hit | undefined => {
    const p = projRef.current;
    const lane = laneAt(y);
    const tick = xToTick(x);
    const audio = [...p.audioClips].reverse().find((a) => a.lane === lane && tick >= a.start && tick < a.start + audioClipTicks(a, p.tempo));
    if (audio) return { id: audio.id, lane, start: audio.start, end: audio.start + audioClipTicks(audio, p.tempo), audio };
    const c = [...p.clips].reverse().find((k) => {
      const pat = p.patterns.find((q) => q.id === k.patternId);
      return pat && k.lane === lane && tick >= k.start && tick < k.start + clipLength(k, pat);
    });
    if (!c) return undefined;
    const pat = p.patterns.find((q) => q.id === c.patternId)!;
    return { id: c.id, lane, start: c.start, end: c.start + clipLength(c, pat), patternId: c.patternId };
  };

  useFrame(() => {
    const c = canvas.current;
    const { w, h } = view.current;
    if (!c || w === 0) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      c.style.width = `${w}px`;
      c.style.height = `${h}px`;
    }
    const pos = engine?.position ?? 0;
    // Follow the playhead while playing.
    if (playing && drag.current === null) {
      const x = tickToX(pos);
      if (x > w * 0.9 || x < 0) view.current.scroll = Math.max(0, pos - (w * 0.1) / view.current.pxPerTick);
    }
    draw(c.getContext('2d')!, dpr, w, h, projRef.current, view.current, pos);
  });

  const onPointerDown = (e: React.PointerEvent) => {
    const rect = wrap.current!.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const p = projRef.current;
    const tick = xToTick(x);
    (e.target as Element).setPointerCapture(e.pointerId);
    if (y >= RULER_H && y < TOP) {
      const key = `loop-${++gestureId}`;
      const sx = tickToX(p.loop.start), ex = tickToX(p.loop.end);
      if (Math.abs(x - sx) <= EDGE_PX) drag.current = { kind: 'loop-start', key };
      else if (Math.abs(x - ex) <= EDGE_PX) drag.current = { kind: 'loop-end', key };
      else if (x > sx && x < ex) drag.current = { kind: 'loop-move', grab: tick, start: p.loop.start, len: p.loop.end - p.loop.start, key };
      else drag.current = { kind: 'loop-new', anchor: snapTick(tick, p.snap, p.timeSignature, true), key };
    } else if (y < RULER_H) {
      drag.current = { kind: 'scrub' };
      engine?.setPosition(snapTick(tick, p.snap, p.timeSignature, true));
    } else if (e.button === 0) {
      const lane = laneAt(y);
      if (lane < 0 || lane >= LANES) return;
      const hit = clipAt(x, y);
      if (hit) {
        setSession({ selectedClip: hit.id });
        if (tickToX(hit.end) - x <= EDGE_PX) {
          drag.current = { kind: 'clip-resize', id: hit.id, start: hit.start, key: `clip-${++gestureId}` };
        } else {
          drag.current = { kind: 'clip', id: hit.id, grab: tick, start: hit.start, key: `clip-${++gestureId}`, moved: false };
        }
      } else {
        placeClip(lane, snapTick(tick, p.snap === 'off' ? 'beat' : p.snap, p.timeSignature, true));
        const added = history.get().clips.at(-1);
        setSession({ selectedClip: added?.id ?? null });
      }
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const rect = wrap.current!.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const d = drag.current;
    const p = projRef.current;
    if (!d) {
      const sx = tickToX(p.loop.start), ex = tickToX(p.loop.end);
      const inLoop = y >= RULER_H && y < TOP;
      const hit = y >= TOP ? clipAt(x, y) : undefined;
      if (hit && tickToX(hit.end) - x <= EDGE_PX) {
        wrap.current!.style.cursor = 'ew-resize';
        return;
      }
      wrap.current!.style.cursor = hit ? 'grab' : inLoop && (Math.abs(x - sx) <= EDGE_PX || Math.abs(x - ex) <= EDGE_PX) ? 'ew-resize' : inLoop && x > sx && x < ex ? 'grab' : 'default';
      return;
    }
    const tick = xToTick(x);
    const snapped = snapTick(tick, p.snap, p.timeSignature);
    const min = p.snap === 'off' ? PPQ / 4 : snapSize(p.snap, p.timeSignature);
    switch (d.kind) {
      case 'scrub':
        engine?.setPosition(snapTick(tick, p.snap, p.timeSignature, true));
        break;
      case 'loop-new': {
        if (Math.abs(snapped - d.anchor) < min) break;
        const start = Math.min(d.anchor, snapped), end = Math.max(d.anchor, snapped);
        update('Set loop region', (q) => { q.loop = { enabled: true, start, end }; }, { mergeKey: d.key });
        break;
      }
      case 'loop-start':
        update('Resize loop', (q) => { q.loop.start = Math.min(snapped, q.loop.end - min); }, { mergeKey: d.key });
        break;
      case 'loop-end':
        update('Resize loop', (q) => { q.loop.end = Math.max(snapped, q.loop.start + min); }, { mergeKey: d.key });
        break;
      case 'clip': {
        const lane = Math.min(LANES - 1, Math.max(0, laneAt(y)));
        const start = snapTick(d.start + (tick - d.grab), p.snap, p.timeSignature);
        d.moved = true;
        moveClip(d.id, lane, start, d.key);
        break;
      }
      case 'clip-resize': {
        const end = Math.max(d.start + min, snapTick(tick, p.snap, p.timeSignature));
        resizeClip(d.id, end - d.start, d.key);
        break;
      }
      case 'loop-move': {
        const start = Math.max(0, snapTick(d.start + (tick - d.grab), p.snap, p.timeSignature));
        update('Move loop', (q) => { q.loop.start = start; q.loop.end = start + d.len; }, { mergeKey: d.key });
        break;
      }
    }
  };

  const onPointerUp = () => { drag.current = null; };

  const onWheel = (e: React.WheelEvent) => {
    const v = view.current;
    if (e.ctrlKey) {
      const rect = wrap.current!.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const at = xToTick(x);
      const barPx = v.pxPerTick * ticksPerBar(history.get().timeSignature);
      const nextBarPx = Math.min(1200, Math.max(16, barPx * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
      v.pxPerTick = nextBarPx / ticksPerBar(history.get().timeSignature);
      v.scroll = Math.max(0, at - x / v.pxPerTick);
    } else {
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      v.scroll = Math.max(0, v.scroll + delta / v.pxPerTick);
    }
  };

  // Beats and starter sets dropped on the timeline land where you let go.
  const drop = useDropTarget(
    (pl) => pl.kind === 'beat' || pl.kind === 'set' || pl.kind === 'sound',
    (pl, cx, cy) => {
      const rect = wrap.current!.getBoundingClientRect();
      const p = projRef.current;
      const lane = Math.min(LANES - 1, Math.max(0, laneAt(cy - rect.top)));
      if (pl.kind === 'sound') {
        // A sample lands where you let go, on the snap grid (a beat when snap is off).
        placeAudioClip(pl.soundId, lane, snapTick(xToTick(cx - rect.left), p.snap === 'off' ? 'beat' : p.snap, p.timeSignature, true));
        setPlayMode('song');
        return;
      }
      const start = snapTick(xToTick(cx - rect.left), 'bar', p.timeSignature, true);
      if (pl.kind === 'beat') addBeatSet(pl.beat);
      else if (pl.kind === 'set') addStarterSet(pl.set);
      placeClip(lane, start);
      setSession({ selectedClip: history.get().clips.at(-1)?.id ?? null });
      setPlayMode('song');
    },
  );

  return (
    <div className="timeline-area">
    <TrackHeads project={project} />
    <div
      className={`timeline${drop.over ? ' drop' : ''}`}
      {...drop.props}
      ref={wrap}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onWheel={onWheel}
      onDoubleClick={(e) => {
        const r = wrap.current!.getBoundingClientRect();
        const y = e.clientY - r.top;
        if (y >= RULER_H && y < TOP) update(projRef.current.loop.enabled ? 'Loop off' : 'Loop on', (q) => { q.loop.enabled = !q.loop.enabled; });
        const hit = y >= TOP ? clipAt(e.clientX - r.left, y) : undefined;
        if (hit?.patternId) { selectPattern(hit.patternId); setSession({ dock: 'rack' }); }
      }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        const r = wrap.current!.getBoundingClientRect();
        const p = projRef.current;
        const lane = Math.min(LANES - 1, Math.max(0, laneAt(e.clientY - r.top)));
        void importSamplesToTimeline([...e.dataTransfer.files], lane, snapTick(xToTick(e.clientX - r.left), p.snap === 'off' ? 'beat' : p.snap, p.timeSignature, true));
        setPlayMode('song');
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        const r = wrap.current!.getBoundingClientRect();
        const hit = clipAt(e.clientX - r.left, e.clientY - r.top);
        if (!hit) return;
        deleteClip(hit.id);
      }}
      data-testid="timeline"
      aria-label="Arrangement timeline"
    >
      <canvas ref={canvas} />
    </div>
    </div>
  );
}

/** Track names with mute and solo, lined up with the timeline lanes. */
function TrackHeads({ project }: { project: Project }) {
  const session = useSession();
  const [renaming, setRenaming] = useState<number | null>(null);
  const anySolo = project.tracks.some((t) => t.solo);
  const set = (lane: number, label: string, fn: (t: TrackSettings) => void) => update(label, (p) => {
    while (p.tracks.length <= lane) p.tracks.push({ name: `Track ${p.tracks.length + 1}`, mute: false, solo: false });
    fn(p.tracks[lane]);
  });
  return (
    <div className="track-heads" style={{ paddingTop: TOP }} aria-label="Tracks">
      {Array.from({ length: LANES }, (_, lane) => {
        const t = trackOf(project, lane);
        const silent = t.mute || (anySolo && !t.solo);
        return (
          <div key={lane} className={`track-head${silent ? ' silent' : ''}`} style={{ height: LANE_H }} data-testid={`track-${lane + 1}`}>
            {renaming === lane ? (
              <input
                autoFocus
                defaultValue={t.name}
                aria-label="Track name"
                onBlur={(e) => { const v = e.target.value.trim(); if (v) set(lane, 'Rename track', (x) => { x.name = v.slice(0, 40); }); setRenaming(null); }}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null); }}
              />
            ) : (
              <span className="track-name" title="Double-click to rename" onDoubleClick={() => setRenaming(lane)}>{t.name}</span>
            )}
            <button
              className={`ms arm${session.armedTrack === lane ? ' on' : ''}${session.armedTrack === lane && session.recording ? ' live' : ''}`}
              aria-pressed={session.armedTrack === lane}
              title={session.armedTrack === lane ? 'Disarm: R goes back to recording notes' : 'Arm for recording: R records your microphone onto this track'}
              onClick={() => void armTrack(lane)}
              data-testid={`track-${lane + 1}-arm`}
            >●</button>
            <button
              className={`ms${t.mute ? ' on' : ''}`}
              aria-pressed={t.mute}
              title={t.mute ? 'Unmute this track' : 'Mute this track (its clips stay, but don\'t play)'}
              onClick={() => set(lane, t.mute ? 'Unmute track' : 'Mute track', (x) => { x.mute = !x.mute; })}
              data-testid={`track-${lane + 1}-mute`}
            >M</button>
            <button
              className={`ms solo${t.solo ? ' on' : ''}`}
              aria-pressed={t.solo}
              title={t.solo ? 'Stop soloing' : 'Solo: hear only soloed tracks'}
              onClick={() => set(lane, t.solo ? 'Unsolo track' : 'Solo track', (x) => { x.solo = !x.solo; })}
              data-testid={`track-${lane + 1}-solo`}
            >S</button>
          </div>
        );
      })}
    </div>
  );
}

// ---------- pop in / pop out ----------

const POP_IN_MS = 170;
const POP_OUT_MS = 140;
const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
let seen: Map<string, { start: number; lane: number; len: number; audio: boolean }> | null = null;
const born = new Map<string, number>();
let ghosts: { start: number; lane: number; len: number; audio: boolean; at: number }[] = [];

/** Notice clips that came or went since the last frame. A big change at once (opening a project, a big undo) doesn't animate. */
function trackClips(p: Project, now: number): void {
  const next = new Map<string, { start: number; lane: number; len: number; audio: boolean }>();
  for (const c of p.clips) {
    const pat = p.patterns.find((q) => q.id === c.patternId);
    if (pat) next.set(c.id, { start: c.start, lane: c.lane, len: clipLength(c, pat), audio: false });
  }
  for (const a of p.audioClips) next.set(a.id, { start: a.start, lane: a.lane, len: audioClipTicks(a, p.tempo), audio: true });
  if (seen && !reduceMotion) {
    const added = [...next.keys()].filter((id) => !seen!.has(id));
    const gone = [...seen.entries()].filter(([id]) => !next.has(id));
    if (added.length + gone.length <= 6) {
      for (const id of added) born.set(id, now);
      for (const [, g] of gone) ghosts.push({ ...g, at: now });
    }
  }
  seen = next;
  ghosts = ghosts.filter((g) => now - g.at < POP_OUT_MS);
  for (const [id, t] of born) if (now - t > POP_IN_MS) born.delete(id);
}

/** 0..1 through a clip's pop-in; 1 when settled. */
function popIn(id: string, now: number): number {
  const t = born.get(id);
  return t === undefined ? 1 : Math.min(1, (now - t) / POP_IN_MS);
}

function easeOutBack(t: number): number {
  const c = 1.6;
  return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
}

/** Scale a clip's drawing around its centre. */
function popTransform(g: CanvasRenderingContext2D, cx: number, cy: number, cw: number, ch: number, scale: number): void {
  g.translate(cx + cw / 2, cy + ch / 2);
  g.scale(scale, scale);
  g.translate(-(cx + cw / 2), -(cy + ch / 2));
}

function draw(g: CanvasRenderingContext2D, dpr: number, w: number, h: number, p: Project, v: { scroll: number; pxPerTick: number }, pos: number) {
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = C.bg;
  g.fillRect(0, 0, w, h);
  const bar = ticksPerBar(p.timeSignature);
  const beat = ticksPerBeat(p.timeSignature);
  const x = (t: number) => (t - v.scroll) * v.pxPerTick;
  const firstBar = Math.floor(v.scroll / bar);
  const lastBar = Math.ceil((v.scroll + w / v.pxPerTick) / bar);
  const barPx = bar * v.pxPerTick;
  const beatPx = beat * v.pxPerTick;

  // Alternating bar shading and grid.
  for (let b = firstBar; b <= lastBar; b++) {
    const bx = x(b * bar);
    if (b % 2 === 1) { g.fillStyle = C.barAlt; g.fillRect(bx, TOP, barPx, h - TOP); }
    if (beatPx >= 10) {
      g.fillStyle = C.beat;
      for (let k = 1; k < p.timeSignature.numerator; k++) g.fillRect(Math.round(bx + k * beatPx), TOP, 1, h - TOP);
    }
    if (beatPx >= 48) {
      g.fillStyle = C.sub;
      const sixteenth = (PPQ / 4) * v.pxPerTick;
      for (let s = 0; s * sixteenth < barPx; s++) {
        const sx = bx + s * sixteenth;
        if (Math.abs(((s * PPQ) / 4) % beat) > 0) g.fillRect(Math.round(sx), TOP, 1, h - TOP);
      }
    }
    g.fillStyle = C.line;
    g.fillRect(Math.round(bx), TOP, 1, h - TOP);
  }

  // Loop region tint in the grid.
  if (p.loop.enabled) {
    g.fillStyle = C.loopTint;
    g.fillRect(x(p.loop.start), TOP, (p.loop.end - p.loop.start) * v.pxPerTick, h - TOP);
  }

  // Ruler.
  g.fillStyle = C.ruler;
  g.fillRect(0, 0, w, TOP);
  g.fillStyle = C.line;
  g.fillRect(0, TOP - 1, w, 1);
  g.fillRect(0, RULER_H - 1, w, 1);
  g.font = '11px "Segoe UI", system-ui, sans-serif';
  g.textBaseline = 'middle';
  const labelEvery = barPx >= 40 ? 1 : barPx >= 20 ? 2 : barPx >= 10 ? 4 : 8;
  for (let b = firstBar; b <= lastBar; b++) {
    const bx = Math.round(x(b * bar));
    g.fillStyle = C.line;
    g.fillRect(bx, b % labelEvery === 0 ? 4 : 12, 1, RULER_H - (b % labelEvery === 0 ? 4 : 12));
    if (b % labelEvery === 0) {
      g.fillStyle = C.text;
      g.fillText(String(b + 1), bx + 4, 11);
    }
    if (beatPx >= 10) {
      for (let k = 1; k < p.timeSignature.numerator; k++) g.fillRect(Math.round(bx + k * beatPx), 16, 1, RULER_H - 16);
    }
  }

  // Named sections (Intro, Chorus...): a purple line down the grid and the name in the ruler.
  for (let i = 0; i < p.markers.length; i++) {
    const m = p.markers[i];
    const mx = Math.round(x(m.start));
    const next = p.markers[i + 1] ? x(p.markers[i + 1].start) : w;
    if (next < 0 || mx > w) continue;
    g.fillStyle = C.accent;
    g.fillRect(mx, 0, 2, RULER_H);
    g.fillStyle = 'rgba(139,92,246,0.35)';
    g.fillRect(mx, TOP, 1, h - TOP);
    const label = m.name;
    const room = next - mx - 30;
    if (room > 16) {
      g.save();
      g.beginPath();
      g.rect(mx + 26, 0, room, RULER_H);
      g.clip();
      g.fillStyle = C.accent;
      g.font = '600 11px "Segoe UI", system-ui, sans-serif';
      g.fillText(label, mx + 28, 11);
      g.restore();
    }
  }

  // Loop strip.
  const lx = x(p.loop.start), lw = (p.loop.end - p.loop.start) * v.pxPerTick;
  g.fillStyle = p.loop.enabled ? C.accentDim : 'rgba(255,255,255,0.04)';
  g.fillRect(lx, RULER_H + 2, lw, LOOP_H - 4);
  g.fillStyle = p.loop.enabled ? C.accent : C.loopOff;
  g.fillRect(lx, RULER_H + 2, 2, LOOP_H - 4);
  g.fillRect(lx + lw - 2, RULER_H + 2, 2, LOOP_H - 4);

  // Track lanes.
  g.fillStyle = C.line;
  for (let l = 1; l <= LANES; l++) g.fillRect(0, TOP + l * LANE_H, w, 1);

  // Clips that just appeared pop in; ones just deleted shrink away.
  const now = performance.now();
  trackClips(p, now);
  for (const gh of ghosts) {
    const t = (now - gh.at) / POP_OUT_MS;
    const cx = x(gh.start), cw = gh.len * v.pxPerTick, cy = TOP + gh.lane * LANE_H + 3, ch = LANE_H - 6;
    g.save();
    popTransform(g, cx, cy, cw, ch, 1 - 0.12 * t);
    g.globalAlpha = 0.8 * (1 - t);
    g.fillStyle = gh.audio ? 'rgba(244,244,247,0.12)' : 'rgba(139,92,246,0.3)';
    g.fillRect(cx, cy, cw, ch);
    g.restore();
  }

  // Clips.
  for (const clip of p.clips) {
    const pat = p.patterns.find((q) => q.id === clip.patternId);
    if (!pat) continue;
    const plen = patternTicks(pat);
    const clen = clipLength(clip, pat);
    const cx = x(clip.start), cw = clen * v.pxPerTick;
    if (cx > w || cx + cw < 0) continue;
    const cy = TOP + clip.lane * LANE_H + 3, ch = LANE_H - 6;
    const pop = popIn(clip.id, now);
    if (pop < 1) { g.save(); popTransform(g, cx, cy, cw, ch, 0.86 + 0.14 * easeOutBack(pop)); }
    const sel = pat.id === p.currentPatternId;
    // Clips on a muted (or not soloed) track are drawn faded.
    g.globalAlpha = laneAudible(p, clip.lane) ? 1 : 0.35;
    g.fillStyle = sel ? 'rgba(139,92,246,0.30)' : 'rgba(139,92,246,0.16)';
    g.fillRect(cx, cy, cw, ch);
    g.fillStyle = sel ? C.accent : 'rgba(139,92,246,0.55)';
    g.fillRect(cx, cy, cw, 1); g.fillRect(cx, cy + ch - 1, cw, 1); g.fillRect(cx, cy, 1, ch); g.fillRect(cx + cw - 1, cy, 1, ch);
    if (clip.id === session.selectedClip) {
      g.strokeStyle = '#f4f4f7';
      g.lineWidth = 1.5;
      g.strokeRect(cx + 0.75, cy + 0.75, cw - 1.5, ch - 1.5);
      g.lineWidth = 1;
    }
    g.save();
    g.beginPath(); g.rect(cx, cy, cw, ch); g.clip();
    g.fillStyle = '#d9d0f5';
    g.fillText(pat.name, cx + 5, cy + 9);
    // A tiny picture of the steps and notes, repeated when the clip is longer than its pattern.
    const pnotes = allNotes(pat);
    const ps = pnotes.map((n) => n.pitch);
    const lo = Math.min(...ps), span = Math.max(1, Math.max(...ps) - lo);
    for (let rep = 0; rep * plen < clen; rep++) {
      const ox = cx + rep * plen * v.pxPerTick;
      if (ox > w) break;
      if (rep > 0) { g.fillStyle = 'rgba(139,92,246,0.45)'; g.fillRect(ox, cy + 12, 1, ch - 12); }
      g.fillStyle = 'rgba(244,244,247,0.55)';
      for (let st = 0; st < pat.steps; st++) {
        if (!pat.rows.some((row) => row[st] > 0)) continue;
        g.fillRect(ox + stepTick(st, pat.swing) * v.pxPerTick, cy + ch - 9, Math.max(1, 0.6 * (960 / 4) * v.pxPerTick), 5);
      }
      g.fillStyle = 'rgba(183,156,255,0.9)';
      for (const n of pnotes) g.fillRect(ox + n.start * v.pxPerTick, cy + 13 + (1 - (n.pitch - lo) / span) * (ch - 26), Math.max(1, n.length * v.pxPerTick - 1), 1.5);
    }
    g.restore();
    if (pop < 1) g.restore();
    g.globalAlpha = 1;
  }

  // Samples on the timeline: a grey block with the sample's outline.
  const spt = secondsPerTick(p.tempo);
  for (const a of p.audioClips) {
    const len = audioClipTicks(a, p.tempo);
    const cx = x(a.start), cw = len * v.pxPerTick;
    if (cx > w || cx + cw < 0) continue;
    const cy = TOP + a.lane * LANE_H + 3, ch = LANE_H - 6;
    const pop = popIn(a.id, now);
    if (pop < 1) { g.save(); popTransform(g, cx, cy, cw, ch, 0.86 + 0.14 * easeOutBack(pop)); }
    g.globalAlpha = laneAudible(p, a.lane) ? 1 : 0.35;
    g.fillStyle = 'rgba(244,244,247,0.08)';
    g.fillRect(cx, cy, cw, ch);
    g.fillStyle = 'rgba(244,244,247,0.35)';
    g.fillRect(cx, cy, cw, 1); g.fillRect(cx, cy + ch - 1, cw, 1); g.fillRect(cx, cy, 1, ch); g.fillRect(cx + cw - 1, cy, 1, ch);
    if (a.id === session.selectedClip) {
      g.strokeStyle = '#f4f4f7';
      g.lineWidth = 1.5;
      g.strokeRect(cx + 0.75, cy + 0.75, cw - 1.5, ch - 1.5);
      g.lineWidth = 1;
    }
    g.save();
    g.beginPath(); g.rect(cx, cy, cw, ch); g.clip();
    const peaks = peaksOf(a.soundId);
    const trim = a.trim ?? 0;
    if (peaks) {
      g.fillStyle = 'rgba(244,244,247,0.5)';
      const mid = cy + 12 + (ch - 14) / 2, amp = (ch - 14) / 2;
      const x0 = Math.max(cx, 0), x1 = Math.min(cx + cw, w);
      for (let px = Math.floor(x0); px < x1; px++) {
        const t0 = trim + ((px - cx) / v.pxPerTick) * spt, t1 = trim + ((px + 1 - cx) / v.pxPerTick) * spt;
        let pk = 0;
        for (let k = Math.floor(t0 / PEAK_SECONDS); k <= Math.min(peaks.length - 1, Math.floor(t1 / PEAK_SECONDS)); k++) pk = Math.max(pk, peaks[k]);
        const hgt = Math.max(0.5, pk * amp);
        g.fillRect(px, mid - hgt, 1, hgt * 2);
      }
    }
    // Fades: a line from the corner to full level.
    const fpx = (sec: number) => (sec / spt) * v.pxPerTick;
    g.strokeStyle = 'rgba(167,139,250,0.9)';
    if (a.fadeIn) { g.beginPath(); g.moveTo(cx, cy + ch); g.lineTo(cx + fpx(a.fadeIn), cy + 1); g.stroke(); }
    if (a.fadeOut) { g.beginPath(); g.moveTo(cx + cw - fpx(a.fadeOut), cy + 1); g.lineTo(cx + cw, cy + ch); g.stroke(); }
    g.fillStyle = '#e4e4ea';
    g.fillText(kit?.sounds.get(a.soundId)?.name ?? 'Missing sample', cx + 5, cy + 9);
    g.restore();
    if (pop < 1) g.restore();
    g.globalAlpha = 1;
  }

  // The take being recorded right now grows in coral from where recording started.
  const take = liveTake();
  if (take && pos > take.start) {
    const tx = x(take.start), tw = (pos - take.start) * v.pxPerTick;
    const ty = TOP + take.lane * LANE_H + 3;
    g.fillStyle = 'rgba(255,154,61,0.22)';
    g.fillRect(tx, ty, tw, LANE_H - 6);
    g.fillStyle = '#ff9a3d';
    g.fillRect(tx, ty, tw, 1); g.fillRect(tx, ty + LANE_H - 7, tw, 1);
    g.fillText('Recording', tx + 5, ty + 9);
  }

  // Empty state.
  if (p.clips.length === 0 && p.audioClips.length === 0 && !take) {
    g.fillStyle = C.text;
    g.textAlign = 'center';
    g.fillText('Click a track to place the selected pattern here, or drag a sample onto it. Drag a clip\'s right edge to repeat it. Switch to Song to play your arrangement.', w / 2, TOP + LANES * LANE_H + 28);
    g.textAlign = 'left';
  }

  // Playhead.
  const px = Math.round(x(pos));
  if (px >= -1 && px <= w + 1) {
    g.fillStyle = C.accent;
    g.fillRect(px, 0, 1, h);
    g.beginPath();
    g.moveTo(px - 5, 0); g.lineTo(px + 6, 0); g.lineTo(px + 0.5, 7); g.closePath();
    g.fill();
  }
}
