import { useSyncExternalStore } from 'react';
import type { LoadedKit } from '../engine/samples';

/**
 * The user's own sample library. Imported audio files are copied into the
 * app's private storage (IndexedDB), so projects keep working even if the
 * original file is moved or deleted. Each sample gets the id `user:<hash>`,
 * the hash of its contents, so importing the same file twice stores it once.
 *
 * Projects only store that id. Opening a project on another computer shows
 * those pads as "Missing" until the same file is imported there.
 */

export interface UserSample { id: string; name: string; bytes: number; added: number }

const DB_NAME = 'veyra-library';
const STORE = 'samples';
const MAX_BYTES = 50 * 1024 * 1024;
export const AUDIO_ACCEPT = '.wav,.mp3,.ogg,.flac,.m4a,.aac,audio/*';

let samples: UserSample[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

/** The library right now (outside React). */
export const librarySamples = (): UserSample[] => samples;

export function useLibrary(): UserSample[] {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => samples);
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

interface Row extends UserSample { data: ArrayBuffer }

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

async function hashOf(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest).slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Load every stored sample into the kit so pads can play them. */
export async function loadLibrary(ctx: BaseAudioContext, kit: LoadedKit): Promise<string[]> {
  const failed: string[] = [];
  let rows: Row[] = [];
  try {
    rows = await tx<Row[]>('readonly', (s) => s.getAll());
  } catch {
    return ['Your sample library could not be opened.'];
  }
  await Promise.all(rows.map(async (r) => {
    try {
      const buffer = await ctx.decodeAudioData(r.data.slice(0));
      kit.sounds.set(r.id, { id: r.id, name: r.name, url: '', buffer });
    } catch {
      failed.push(r.name);
    }
  }));
  samples = rows.map(({ id, name, bytes, added }) => ({ id, name, bytes, added })).sort((a, b) => a.name.localeCompare(b.name));
  emit();
  return failed.length ? [`Could not read ${failed.join(', ')} from your sample library.`] : [];
}

export interface ImportResult { imported: UserSample[]; errors: string[] }

/** Decode, store and register audio files. Files that fail are reported, not thrown. */
export async function importFiles(ctx: BaseAudioContext, kit: LoadedKit, files: File[], maxBytes = MAX_BYTES): Promise<ImportResult> {
  const imported: UserSample[] = [];
  const errors: string[] = [];
  for (const file of files) {
    if (file.size > maxBytes) {
      errors.push(`${file.name} is over ${Math.round(maxBytes / 1048576)} MB. Trim it or save it as MP3 first.`);
      continue;
    }
    try {
      const data = await file.arrayBuffer();
      const buffer = await ctx.decodeAudioData(data.slice(0));
      const id = `user:${await hashOf(data)}`;
      const name = file.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Sample';
      const existing = samples.find((s) => s.id === id);
      const entry: UserSample = existing ?? { id, name, bytes: data.byteLength, added: Date.now() };
      if (!existing) {
        await tx('readwrite', (s) => s.put({ ...entry, data } satisfies Row));
        samples = [...samples, entry].sort((a, b) => a.name.localeCompare(b.name));
      }
      kit.sounds.set(id, { id, name: entry.name, url: '', buffer });
      imported.push(entry);
    } catch {
      errors.push(`${file.name} could not be read as audio. WAV, MP3, OGG and FLAC work.`);
    }
  }
  emit();
  return { imported, errors };
}

/** Remove a sample from the library. Pads using it will show as missing. */
export async function removeSample(kit: LoadedKit, id: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(id));
  kit.sounds.delete(id);
  samples = samples.filter((s) => s.id !== id);
  emit();
}
