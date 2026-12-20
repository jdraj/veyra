import { useMemo, useState } from 'react';
import { STARTER_BEATS, STARTER_SYNTHS } from '../../packs/builtin';
import type { PresetCategory } from '../../packs/types';
import { STARTER_PAD_ORDER } from '../../project/model';
import { addBeatSet, deleteSample, importSamples, loadSynthPreset, pickAudioFiles, SOUND_MIME } from '../actions';
import { Icon } from '../components/icons';
import { openMenu } from '../components/ContextMenu';
import { AUDIO_ACCEPT, useLibrary, type UserSample } from '../library';
import { engine, kit, useSession } from '../state';

/**
 * The browser: every pack grouped into collapsible sections, with search.
 * Sounds and presets preview on click; presets load with their Load button
 * or a double-click; beat sets are added as a new pattern.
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
  /** A sound id that can be dragged onto a pad or a channel rack row. */
  drag?: string;
  menu?: (e: React.MouseEvent) => void;
}
interface Group { key: string; label: string; children?: Group[]; items?: Item[]; tools?: React.ReactNode; empty?: string }

const OPEN_KEY = 'veyra.browser.open.v1';
function loadOpen(): Set<string> {
  try {
    const raw = localStorage.getItem(OPEN_KEY);
    if (raw) return new Set(JSON.parse(raw) as string[]);
  } catch { /* ignore */ }
  return new Set(['mine', 'kits', 'kits/veyra-starter', 'synths', 'synths/veyra-starter-synths', 'beats', 'beats/veyra-starter-beats']);
}

const CATEGORY_ORDER: PresetCategory[] = ['Bass', 'Lead', 'Pad', 'Pluck', 'Keys'];

function buildTree(library: UserSample[]): Group[] {
  const sounds = kit ? [...kit.sounds.values()].filter((s) => !s.id.startsWith('user:')).sort((a, b) => STARTER_PAD_ORDER.indexOf(a.id) - STARTER_PAD_ORDER.indexOf(b.id)) : [];
  const kitName = kit?.manifest.name ?? 'Veyra Starter Kit';
  return [
    {
      key: 'mine', label: 'My samples',
      empty: 'Import your own WAV, MP3, OGG or FLAC files, or drop them here. Then drag one onto a pad or a channel rack row.',
      tools: (
        <button className="btn small" data-testid="import-samples" onClick={() => { void pickAudioFiles(AUDIO_ACCEPT, true).then((f) => importSamples(f)); }}>Import samples...</button>
      ),
      items: library.map((u) => ({
        key: `sample/${u.id}`, label: u.name, meta: `${Math.max(1, Math.round(u.bytes / 1024))} KB`,
        search: `${u.name} my samples user`, title: `Preview ${u.name}. Drag it onto a pad or a channel rack row to use it.`,
        onClick: () => engine?.previewSound(u.id),
        drag: u.id,
        menu: (e: React.MouseEvent) => {
          e.preventDefault();
          openMenu(e.clientX, e.clientY, [{ label: 'Remove from library', action: () => { void deleteSample(u.id); } }], u.name);
        },
      })),
    },
    {
      key: 'kits', label: 'Drum kits',
      children: [{
        key: 'kits/veyra-starter', label: kitName,
        items: sounds.map((s) => {
          const pad = STARTER_PAD_ORDER.indexOf(s.id);
          return {
            key: `sound/${s.id}`, label: s.name, meta: pad >= 0 ? `Pad ${pad + 1}` : undefined,
            search: `${s.name} ${kitName} drum`, title: `Preview ${s.name}. Drag it onto a pad to swap sounds.`,
            onClick: () => engine?.previewSound(s.id),
            drag: s.id,
          };
        }),
      }],
    },
    {
      key: 'synths', label: 'Synth presets',
      children: [{
        key: `synths/${STARTER_SYNTHS.id}`, label: STARTER_SYNTHS.name,
        children: CATEGORY_ORDER.map((cat) => ({
          key: `synths/${STARTER_SYNTHS.id}/${cat}`, label: cat,
          items: STARTER_SYNTHS.presets.filter((p) => p.category === cat).map((p) => ({
            key: `preset/${p.id}`, label: p.name, search: `${p.name} ${p.category} ${STARTER_SYNTHS.name} synth preset`,
            title: `Click to hear ${p.name}. Double-click or Load to use it on the synth.`,
            onClick: () => engine?.previewPreset(p.params),
            onDoubleClick: () => loadSynthPreset(p),
            action: { label: 'Load', run: () => loadSynthPreset(p) },
          })),
        })),
      }],
    },
    {
      key: 'beats', label: 'Beat sets',
      children: [{
        key: `beats/${STARTER_BEATS.id}`, label: STARTER_BEATS.name,
        items: STARTER_BEATS.beats.map((b) => ({
          key: `beat/${b.id}`, label: b.name, meta: `${b.tempo} BPM`, search: `${b.name} ${b.genre} ${STARTER_BEATS.name} beat pattern`,
          title: `${b.genre}, ${b.steps} steps, made at ${b.tempo} BPM. Click to add it as a new pattern in the channel rack.`,
          onClick: () => addBeatSet(b),
        })),
      }],
    },
  ];
}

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
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(loadOpen);
  const [dropping, setDropping] = useState(false);
  const tree = useMemo(() => filterTree(buildTree(library), query.trim()), [query, kit, library]);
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
        >
          <span className={`chev${isOpen ? ' open' : ''}`}><Icon.chevron /></span>
          <span className="label">{g.label}</span>
          <span className="count">{countItems(g)}</span>
        </button>
        {isOpen && (
          <div>
            {g.tools && !searching && <div className="lib-tools">{g.tools}</div>}
            {g.empty && !g.items?.length && !searching && <div className="hint" style={{ paddingLeft: 22 }}>{g.empty}</div>}
            {g.children?.map((c) => renderGroup(c, depth + 1))}
            {g.items?.map((it) => (
              <div key={it.key} className="item" style={{ paddingLeft: 22 + depth * 12 }} title={it.title}
                role="button" tabIndex={0}
                onClick={it.onClick} onDoubleClick={it.onDoubleClick}
                onContextMenu={it.menu}
                draggable={!!it.drag}
                onDragStart={it.drag ? (e) => { e.dataTransfer.setData(SOUND_MIME, it.drag!); e.dataTransfer.effectAllowed = 'copy'; } : undefined}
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
          placeholder="Search sounds, presets, beats"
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
