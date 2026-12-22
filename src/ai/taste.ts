import type Anthropic from '@anthropic-ai/sdk';
import { useSyncExternalStore } from 'react';

/**
 * Roadmap stage 7, learning your taste: Veyra notes which AI changes you keep
 * and which you undo, and anything you ask it to remember ("I like dark,
 * short reverbs"). A short summary goes with each request so the AI leans
 * toward what you keep. The notes stay on this PC (localStorage); you can read,
 * delete and clear them in the AI settings, or switch learning off.
 */

type Tool = Anthropic.Beta.BetaTool;

export interface TasteOutcome { at: number; request: string; changes: string[]; kept: boolean }
export interface TasteNote { id: string; at: number; text: string }
export interface Taste { learn: boolean; outcomes: TasteOutcome[]; notes: TasteNote[] }

const KEY = 'veyra.aiTaste.v1';
export const MAX_OUTCOMES = 40;
export const MAX_NOTES = 30;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function load(): Taste {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const outcomes = Array.isArray(raw.outcomes) ? raw.outcomes.filter((o: TasteOutcome) => o && typeof o.request === 'string' && Array.isArray(o.changes) && typeof o.kept === 'boolean').slice(-MAX_OUTCOMES) : [];
    const notes = Array.isArray(raw.notes) ? raw.notes.filter((n: TasteNote) => n && typeof n.text === 'string' && typeof n.id === 'string').slice(-MAX_NOTES) : [];
    return { learn: raw.learn !== false, outcomes, notes };
  } catch {
    return { learn: true, outcomes: [], notes: [] };
  }
}

let taste: Taste = typeof localStorage === 'undefined' ? { learn: true, outcomes: [], notes: [] } : load();
const listeners = new Set<() => void>();
function save(next: Taste): void {
  taste = next;
  try { localStorage.setItem(KEY, JSON.stringify(taste)); } catch { /* storage full or blocked */ }
  listeners.forEach((fn) => fn());
}
export const getTaste = (): Taste => taste;
export function useTaste(): Taste {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => taste);
}

/** Remember whether a reply's changes were kept or undone. */
export function recordOutcome(request: string, changes: string[], kept: boolean): void {
  if (!taste.learn || !changes.length) return;
  save({ ...taste, outcomes: [...taste.outcomes, { at: Date.now(), request: clip(request.trim(), 160), changes: changes.slice(0, 6).map((c) => clip(c, 120)), kept }].slice(-MAX_OUTCOMES) });
}

export function addNote(text: string): TasteNote | null {
  const t = clip(text.trim().replace(/\s+/g, ' '), 200);
  if (!t) return null;
  const existing = taste.notes.find((n) => n.text.toLowerCase() === t.toLowerCase());
  if (existing) return existing;
  const note = { id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, at: Date.now(), text: t };
  save({ ...taste, notes: [...taste.notes, note].slice(-MAX_NOTES) });
  return note;
}

export function removeNote(id: string): void { save({ ...taste, notes: taste.notes.filter((n) => n.id !== id) }); }
export function removeOutcome(at: number): void { save({ ...taste, outcomes: taste.outcomes.filter((o) => o.at !== at) }); }
export function clearTaste(): void { save({ ...taste, outcomes: [], notes: [] }); }
export function setLearning(on: boolean): void { save({ ...taste, learn: on }); }

/** What goes with each request (empty when there is nothing, or learning is off). */
export function tasteSummary(t: Taste = taste, recent = 12): string {
  if (!t.learn) return '';
  const lines: string[] = [];
  if (t.notes.length) lines.push('The user asked you to remember:', ...t.notes.map((n) => `- ${n.text}`));
  const last = t.outcomes.slice(-recent);
  const kept = last.filter((o) => o.kept), undone = last.filter((o) => !o.kept);
  if (kept.length) lines.push('Recent AI changes the user kept:', ...kept.map((o) => `- "${o.request}": ${o.changes.join('; ')}`));
  if (undone.length) lines.push('Recent AI changes the user undid (avoid repeating them):', ...undone.map((o) => `- "${o.request}": ${o.changes.join('; ')}`));
  return lines.join('\n');
}

export const TASTE_TOOL_NAMES = new Set(['remember_preference']);

export function tasteTools(): Tool[] {
  return [{
    name: 'remember_preference',
    description: 'Save a lasting preference the user states about their taste or way of working ("I like dark, short reverbs", "never add delay to my vocals", "I mix bass-heavy"). Only when they say it should hold in general or ask you to remember it, not for a one-off request. Saved on this PC; the user can see and delete it in AI settings.',
    input_schema: {
      type: 'object', additionalProperties: false, required: ['preference'],
      properties: { preference: { type: 'string', description: 'One short sentence in the user\'s voice, like "I like dark, short reverbs"' } },
    },
  }];
}

export function runTasteTool(input: Record<string, unknown>): { text: string; change: string } {
  const note = addNote(String(input.preference ?? ''));
  if (!note) return { text: 'Nothing to remember.', change: '' };
  return { text: JSON.stringify({ ok: true, remembered: note.text }), change: `remembered "${clip(note.text, 60)}"` };
}
