import { useMemo, useState } from 'react';
import { ATMOSPHERE_SYNTHS, INSTRUMENT_CATEGORIES, INSTRUMENTS, MORE_BEATS, STARTER_BEATS, STARTER_SYNTHS } from '../../packs/builtin';
import { STARTER_SETS } from '../../packs/sets';
import { VIOLET_PRESETS } from '../../packs/violet';
import type { PresetCategory, SynthPreset, VioletPreset } from '../../packs/types';
import { ESSENTIALS_KIT_ID, RECORDED_KIT_ID, STARTER_KIT_ID, STARTER_PAD_ORDER } from '../../project/model';
import { addBeatSet, deleteSample, importSamples, pickAudioFiles } from '../actions';
import { addInstrument, addStarterSet, loadSynthPreset, loadVioletPreset, openViolet } from '../channels';
import { findRecorded } from '../../engine/instruments/recorded';
import { beginDrag, type DragPayload } from '../components/drag';
import { Glyph, Icon, type IconName } from '../components/icons';
import { openMenu } from '../components/ContextMenu';
import { AUDIO_ACCEPT, useLibrary, type UserSample } from '../library';
import { activeKey, engine, history, kit, useSession } from '../state';
import { FX_PRESETS, type FxPreset } from '../../packs/effects';
import { EFFECT_SPECS } from '../../project/effects';
import { addFxPreset } from '../shaping';
import { openShaper } from '../shaper/SoundShaper';
import { removeMyPreset, useMyPresets } from '../myPresets';
import { PRESET_CATEGORIES, type UserPresets } from '../../packs/userPresets';

/** Put an effects pack chain on the selected channel (or just the selected drum sound) and show it in the Sound shaper. */
function addFxToSelected(p: FxPreset): void {
  addFxPreset(activeKey(history.get()), p, (id) => kit?.sounds.get(id)?.name);
  openShaper('effects');
}

/**
 * The browser: every pack grouped into collapsible sections, with search.
 * Sounds, instruments and presets preview on click; presets load with their
 * Load button or a double-click; beat sets and starter sets are added as a
 * new pattern. Anything can be dragged to where it is used.
 */

interface Item {
  key: string;
  label: string;
  meta?: string;
  search: string;
  title: string;
  onClick: () => void;
  onDoubleClick?: () => void;
  action?: { label: string; run: () => void };
  /** What dragging this item carries (onto pads, the channel rack or the timeline). */
  drag?: DragPayload;
  menu?: (e: React.MouseEvent) => void;
}
interface Group { key: string; label: string; icon?: IconName; children?: Group[]; items?: Item[]; tools?: React.ReactNode; empty?: string }

const OPEN_KEY = 'veyra.browser.open.v2';
function loadOpen(): Set<string> {
  try {
    const raw = localStorage.getItem(OPEN_KEY);
    if (raw) return new Set(JSON.parse(raw) as string[]);
  } catch { /* ignore */ }
  return new Set(['sets', 'instruments', 'drums', 'mine']);
}

const CATEGORY_ICONS: Record<string, IconName> = {
  Kicks: 'kick', Snares: 'snare', Claps: 'clap', Hats: 'hat', Cymbals: 'hat', '808s': 'bass', Percussion: 'perc', World: 'perc', FX: 'fx',
  Bass: 'bass', Lead: 'wave', Pad: 'cloud', Pluck: 'note', Keys: 'keys', Atmosphere: 'cloud',
  Piano: 'piano', Guitar: 'guitar', '808': 'bass', Strings: 'note', 'Brass & wind': 'note', Mallets: 'keys',
};
const DRUM_CATEGORIES = ['Kicks', 'Snares', 'Claps', 'Hats', 'Cymbals', '808s', 'Percussion', 'World', 'FX'];
const CATEGORY_ORDER: PresetCategory[] = ['Bass', 'Lead', 'Pad', 'Pluck', 'Keys'];

function soundItem(id: string, name: string, meta?: string, extra = ''): Item {
  return {
    key: `sound/${id}`, label: name, meta,
    search: `${name} ${extra} drum sound`, title: `Click to hear ${name}. Drag it onto a pad, a channel rack row or a timeline track to use it.`,
    onClick: () => engine?.previewSound(id),
    drag: { kind: 'sound', soundId: id },
  };
}

function presetItems(presets: SynthPreset[], packName: string): Item[] {
  return presets.map((p) => ({
    key: `preset/${p.id}`, label: p.name, search: `${p.name} ${p.category} ${packName} synth preset`,
    title: `Click to hear ${p.name}. Double-click or Load: use it on the selected synth (or as a new channel). Drag it onto the channel rack for a new channel.`,
    onClick: () => engine?.previewPreset(p.params),
    onDoubleClick: () => loadSynthPreset(p),
    action: { label: 'Load', run: () => loadSynthPreset(p) },
    drag: { kind: 'synth-preset', preset: p },
  }));
}

function violetItems(presets: VioletPreset[], packName: string): Item[] {
  const load = (p: VioletPreset) => { loadVioletPreset(p); openViolet(); };
  return presets.map((p) => ({
    key: `violet/${p.id}`, label: p.name, search: `${p.name} ${p.category} ${packName} violet synth preset`,
    title: `Click to hear ${p.name}. Double-click or Load: use it on the selected Violet (or as a new channel) and open its knobs. Drag it onto the channel rack for a new channel.`,
    onClick: () => engine?.previewViolet(p.params),
    onDoubleClick: () => load(p),
    action: { label: 'Load', run: () => load(p) },
    drag: { kind: 'violet-preset', preset: p },
  }));
}

function fxItem(p: FxPreset, extra: string): Item {
  return {
    key: `fx/${p.id}`, label: p.name, search: `${p.name} ${p.category} ${extra} effect fx chain ${p.effects.map((e) => EFFECT_SPECS[e.type].name).join(' ')}`,
    title: `${p.effects.map((e) => EFFECT_SPECS[e.type].name).join(' + ')}. Click to put it on the selected channel or drum sound, or drag it onto a channel in the channel rack or mixer.`,
    onClick: () => addFxToSelected(p),
    action: { label: 'Add', run: () => addFxToSelected(p) },
    drag: { kind: 'fx-preset', preset: p } as DragPayload,
  };
}

function removeMenu(id: string, name: string) {
  return (e: React.MouseEvent) => {
    e.preventDefault();
    openMenu(e.clientX, e.clientY, [{ label: 'Remove from My presets', action: () => removeMyPreset(id) }], name);
  };
}

function buildTree(library: UserSample[], mine: UserPresets): Group[] {
  const all = kit ? [...kit.sounds.values()] : [];
  const starter = all.filter((s) => s.kitId === STARTER_KIT_ID).sort((a, b) => STARTER_PAD_ORDER.indexOf(a.id) - STARTER_PAD_ORDER.indexOf(b.id));
  // The real recordings first in each category.
  const more = [...all.filter((s) => s.kitId === RECORDED_KIT_ID), ...all.filter((s) => s.kitId === ESSENTIALS_KIT_ID)];
  const starterName = kit?.manifest.name ?? 'Veyra Starter Kit';
  return [
    {
      key: 'sets', label: 'Starter sets', icon: 'sparkle',
      items: STARTER_SETS.map((st) => ({
        key: `set/${st.id}`, label: st.name, meta: `${st.tempo} BPM`,
        search: `${st.name} ${st.genre} starter set song idea ${st.description}`,
        title: `${st.genre}. ${st.description} Click (or drag onto the timeline) to add it: its instruments become channels and it gets its own pattern.`,
        onClick: () => addStarterSet(st),
        drag: { kind: 'set', set: st },
      })),
    },
    {
      key: 'instruments', label: 'Instruments', icon: 'keys',
      children: INSTRUMENT_CATEGORIES.map((cat) => ({
        key: `instruments/${cat}`, label: cat, icon: CATEGORY_ICONS[cat],
        items: INSTRUMENTS.filter((i) => i.category === cat).map((i) => ({
          key: `inst/${i.id}`, label: i.name, search: `${i.name} ${cat} instrument sampled ${findRecorded(i.instrumentId) ? 'recorded real acoustic' : ''}`,
          title: `Click to hear ${i.name}. Double-click, Add, or drag it onto the channel rack to add it as a channel.`,
          onClick: () => engine?.previewInstrument(i.instrumentId, i.params),
          onDoubleClick: () => addInstrument(i),
          action: { label: 'Add', run: () => addInstrument(i) },
          drag: { kind: 'instrument', preset: i },
        })),
      })),
    },
    {
      key: 'synths', label: 'Synth presets', icon: 'wave',
      children: [
        ...CATEGORY_ORDER.map((cat) => ({
          key: `synths/${cat}`, label: cat, icon: CATEGORY_ICONS[cat],
          items: presetItems(STARTER_SYNTHS.presets.filter((p) => p.category === cat), STARTER_SYNTHS.name),
        })),
        { key: 'synths/Atmosphere', label: 'Atmosphere', icon: 'cloud' as IconName, items: presetItems(ATMOSPHERE_SYNTHS.presets, ATMOSPHERE_SYNTHS.name) },
      ],
    },
    {
      key: 'violet', label: 'Violet synth', icon: 'violet',
      children: PRESET_CATEGORIES.map((cat) => ({
        key: `violet/${cat}`, label: cat, icon: CATEGORY_ICONS[cat],
        items: violetItems(VIOLET_PRESETS.filter((p) => p.category === cat), ''),
      })).filter((g) => g.items.length),
    },
    {
      key: 'drums', label: 'Drum sounds', icon: 'kick',
      children: [
        ...DRUM_CATEGORIES.map((cat) => ({
          key: `drums/${cat}`, label: cat, icon: CATEGORY_ICONS[cat],
          items: more.filter((s) => s.category === cat).map((s) => (s.kitId === RECORDED_KIT_ID ? soundItem(s.id, s.name, 'Real', `${cat} recorded real acoustic`) : soundItem(s.id, s.name, undefined, `${cat} essentials`))),
        })).filter((g) => g.items.length),
        {
          key: 'drums/starter', label: starterName, icon: 'folder' as IconName,
          items: starter.map((s) => {
            const pad = STARTER_PAD_ORDER.indexOf(s.id);
            return soundItem(s.id, s.name, pad >= 0 ? `Pad ${pad + 1}` : undefined, starterName);
          }),
        },
      ],
    },
    {
      key: 'effects', label: 'Effects pack', icon: 'fx',
      children: [...new Set(FX_PRESETS.map((p) => p.category))].map((cat) => ({
        key: `effects/${cat}`, label: cat, icon: 'fx' as IconName,
        items: FX_PRESETS.filter((p) => p.category === cat).map((p) => fxItem(p, cat)),
      })),
    },
    {
      key: 'my-presets', label: 'My presets', icon: 'star',
      empty: 'Synth patches and effect chains you save show here, for every project. Ask the AI to "design a warm 80s pluck and save it", or use Save preset in the Sound shaper.',
      children: [
        {
          key: 'my-presets/synths', label: 'Synths', icon: 'wave' as IconName,
          items: presetItems(mine.synths, 'My presets').map((it, i) => ({ ...it, menu: removeMenu(mine.synths[i].id, mine.synths[i].name) })),
        },
        {
          key: 'my-presets/violets', label: 'Violet', icon: 'violet' as IconName,
          items: violetItems(mine.violets, 'My presets').map((it, i) => ({ ...it, menu: removeMenu(mine.violets[i].id, mine.violets[i].name) })),
        },
        {
          key: 'my-presets/chains', label: 'Effect chains', icon: 'fx' as IconName,
          items: mine.chains.map((p) => ({ ...fxItem(p, 'my presets'), menu: removeMenu(p.id, p.name) })),
        },
      ].filter((g) => g.items.length),
    },
    {
      key: 'beats', label: 'Beat sets', icon: 'grid',
      items: [...STARTER_BEATS.beats, ...MORE_BEATS.beats].map((b) => ({
        key: `beat/${b.id}`, label: b.name, meta: `${b.tempo} BPM`, search: `${b.name} ${b.genre} beat pattern drums`,
        title: `${b.genre}, ${b.steps} steps, made at ${b.tempo} BPM. Click (or drag onto the timeline) to add it as a new pattern.`,
        onClick: () => addBeatSet(b),
        drag: { kind: 'beat', beat: b },
      })),
    },
    {
      key: 'mine', label: 'My samples', icon: 'user',
      empty: 'Import your own WAV, MP3, OGG or FLAC files, or drop them here. Then drag one onto a pad, a channel rack row or a timeline track.',
      tools: (
        <button className="btn small" data-testid="import-samples" onClick={() => { void pickAudioFiles(AUDIO_ACCEPT, true).then((f) => importSamples(f)); }}>Import samples...</button>
      ),
      items: library.map((u) => ({
        key: `sample/${u.id}`, label: u.name, meta: `${Math.max(1, Math.round(u.bytes / 1024))} KB`,
        search: `${u.name} my samples user`, title: `Preview ${u.name}. Drag it onto a pad, a channel rack row or a timeline track to use it.`,
        onClick: () => engine?.previewSound(u.id),
        drag: { kind: 'sound', soundId: u.id },
        menu: (e: React.MouseEvent) => {
          e.preventDefault();
          openMenu(e.clientX, e.clientY, [{ label: 'Remove from library', action: () => { void deleteSample(u.id); } }], u.name);
        },
      })),
    },
  ];
}

const DRAG_ICON: Record<DragPayload['kind'], IconName> = { sound: 'kick', 'synth-preset': 'wave', 'violet-preset': 'violet', instrument: 'piano', beat: 'grid', set: 'sparkle', 'fx-preset': 'fx' };

function filterTree(groups: Group[], q: string): Group[] {
  if (!q) return groups;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const match = (it: Item) => words.every((w) => it.search.toLowerCase().includes(w));
  const walk = (g: Group): Group | null => {
    const items = g.items?.filter(match);
    const children = g.children?.map(walk).filter((c): c is Group => !!c);
    if (!(items?.length) && !(children?.length)) return null;
    if (g.key === 'mine' && !items?.length) return null;
    return { ...g, items, children };
  };
  return groups.map(walk).filter((g): g is Group => !!g);
}

function countItems(g: Group): number {
  return (g.items?.length ?? 0) + (g.children?.reduce((n, c) => n + countItems(c), 0) ?? 0);
}

export function SoundBrowser() {
  useSession(); // re-render once the kit has loaded
  const library = useLibrary();
  const mine = useMyPresets();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(loadOpen);
  const [dropping, setDropping] = useState(false);
  const tree = useMemo(() => filterTree(buildTree(library, mine), query.trim()), [query, kit, library, mine]);
  const searching = query.trim().length > 0;

  const toggle = (key: string) => {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      try { localStorage.setItem(OPEN_KEY, JSON.stringify([...next])); } catch { /* ignore */ }
      return next;
    });
  };

  const renderGroup = (g: Group, depth: number) => {
    const isOpen = searching || open.has(g.key);
    return (
      <div key={g.key} className="tree-group">
        <button
          className={`tree-head depth-${depth}`}
          aria-expanded={isOpen}
          onClick={() => !searching && toggle(g.key)}
          style={{ paddingLeft: 6 + depth * 12 }}
          data-testid={`group-${g.key}`}
        >
          <span className={`chev${isOpen ? ' open' : ''}`}><Icon.chevron /></span>
          {g.icon && <Glyph name={g.icon} size={13} />}
          <span className="label">{g.label}</span>
          <span className="count">{countItems(g)}</span>
        </button>
        {isOpen && (
          <div className="tree-body">
            {g.tools && !searching && <div className="lib-tools">{g.tools}</div>}
            {g.empty && !g.items?.length && !g.children?.length && !searching && <div className="hint" style={{ paddingLeft: 22 }}>{g.empty}</div>}
            {g.children?.map((c) => renderGroup(c, depth + 1))}
            {g.items?.map((it) => (
              <div key={it.key} className="item" style={{ ['--pad' as string]: `${22 + depth * 12}px` }} title={it.title}
                role="button" tabIndex={0}
                onClick={it.onClick} onDoubleClick={it.onDoubleClick}
                onContextMenu={it.menu}
                onPointerDown={it.drag ? (e) => beginDrag(e, it.drag!, it.label, it.drag!.kind === 'instrument' ? CATEGORY_ICONS[it.drag!.preset.category] : DRAG_ICON[it.drag!.kind]) : undefined}
                onKeyDown={(e) => { if (e.key === 'Enter') it.onClick(); }}
                data-testid={it.key}
              >
                <span className="name">{it.label}</span>
                {it.meta && <span className="meta">{it.meta}</span>}
                {it.action && (
                  <button className="item-action" onClick={(e) => { e.stopPropagation(); it.action!.run(); }} data-testid={`${it.key}/load`}>{it.action.label}</button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      className={`browser${dropping ? ' drop' : ''}`}
      aria-label="Browser"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDropping(false); }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDropping(false);
        void importSamples([...e.dataTransfer.files]);
      }}
    >
      <div className="panel-title">Browser</div>
      <div className="search">
        <Icon.search />
        <input
          placeholder="Search sounds, instruments, sets"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }}
          aria-label="Search the browser"
        />
        {query && <button className="btn small ghost" onClick={() => setQuery('')} aria-label="Clear search">×</button>}
      </div>
      <div className="list">
        {tree.map((g) => renderGroup(g, 0))}
        {tree.length === 0 && <div className="hint">Nothing matches "{query}".</div>}
      </div>
    </aside>
  );
}
