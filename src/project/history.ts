/**
 * Project state with undo/redo. Every change goes through `apply`, which
 * records a before/after snapshot. Rapid changes with the same `mergeKey`
 * (dragging a knob, turning K1) collapse into one undo step.
 */

export interface ApplyOptions {
  mergeKey?: string;
  /** Merge with the last step of the same `mergeKey` however long ago it was (an AI reply that runs for a while). */
  mergeAlways?: boolean;
  /** Changes like selecting a tool: update state, skip the undo history. */
  skipHistory?: boolean;
}

interface Entry<T> {
  label: string;
  before: T;
  after: T;
  mergeKey?: string;
  at: number;
}

const MERGE_WINDOW_MS = 1000;
const MAX_HISTORY = 200;

export class History<T> {
  private state: T;
  private past: Entry<T>[] = [];
  private future: Entry<T>[] = [];
  private listeners = new Set<() => void>();
  private revision = 0;
  private savedRevision = 0;

  constructor(initial: T, private readonly clone: (v: T) => T = (v) => structuredClone(v), private readonly now = () => Date.now()) {
    this.state = initial;
  }

  get = (): T => this.state;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  /** Mutate a copy of the state in `recipe`; the copy becomes the new state. */
  apply(label: string, recipe: (draft: T) => void, opts: ApplyOptions = {}): void {
    const before = this.state;
    const draft = this.clone(before);
    recipe(draft);
    if (JSON.stringify(draft) === JSON.stringify(before)) return;
    this.state = draft;
    this.revision++;
    if (!opts.skipHistory) {
      const last = this.past[this.past.length - 1];
      const t = this.now();
      if (opts.mergeKey && last && last.mergeKey === opts.mergeKey && (opts.mergeAlways || t - last.at < MERGE_WINDOW_MS)) {
        last.after = draft;
        last.label = label;
        last.at = t;
      } else {
        this.past.push({ label, before, after: draft, mergeKey: opts.mergeKey, at: t });
        if (this.past.length > MAX_HISTORY) this.past.shift();
      }
      this.future = [];
    }
    this.emit();
  }

  undo(): string | null {
    const e = this.past.pop();
    if (!e) return null;
    this.future.push(e);
    this.state = e.before;
    this.revision++;
    this.emit();
    return e.label;
  }

  redo(): string | null {
    const e = this.future.pop();
    if (!e) return null;
    this.past.push(e);
    this.state = e.after;
    this.revision++;
    this.emit();
    return e.label;
  }

  /** Replace everything (new or opened project): history starts fresh. */
  reset(next: T): void {
    this.state = next;
    this.past = [];
    this.future = [];
    this.revision++;
    this.savedRevision = this.revision;
    this.emit();
  }

  /** Treat the current state as not saved (e.g. work restored from an autosave). */
  markUnsaved(): void {
    this.savedRevision = -1;
    this.emit();
  }

  markSaved(): void {
    this.savedRevision = this.revision;
    this.emit();
  }

  /** Rename the newest undo step, if it still has this merge key. */
  relabelLast(mergeKey: string, label: string): void {
    const last = this.past[this.past.length - 1];
    if (last?.mergeKey === mergeKey) { last.label = label; this.emit(); }
  }

  /** The merge key of the newest undo step, to check it is still on top. */
  get lastMergeKey(): string | undefined { return this.past[this.past.length - 1]?.mergeKey; }

  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }
  get undoLabel(): string | undefined { return this.past[this.past.length - 1]?.label; }
  get redoLabel(): string | undefined { return this.future[this.future.length - 1]?.label; }
  get dirty(): boolean { return this.revision !== this.savedRevision; }
  get version(): number { return this.revision; }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}
