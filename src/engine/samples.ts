/** Loading sample kits (a kit.json manifest plus audio files). */

export interface KitManifest {
  id: string;
  name: string;
  version: number;
  license?: string;
  sounds: { id: string; name: string; file: string }[];
}

export interface LoadedSound {
  id: string;
  name: string;
  url: string;
  buffer: AudioBuffer;
}

export interface LoadedKit {
  manifest: KitManifest;
  sounds: Map<string, LoadedSound>;
}

export function kitBaseUrl(kitId: string): string {
  return new URL(`kits/${kitId}/`, document.baseURI).href;
}

export async function loadKit(ctx: BaseAudioContext, baseUrl: string): Promise<LoadedKit> {
  const res = await fetch(new URL('kit.json', baseUrl));
  if (!res.ok) throw new Error(`Could not load kit manifest (${res.status})`);
  const manifest = (await res.json()) as KitManifest;
  const sounds = new Map<string, LoadedSound>();
  await Promise.all(manifest.sounds.map(async (s) => {
    const url = new URL(s.file, baseUrl).href;
    const r = await fetch(url);
    if (!r.ok) throw new Error(`Could not load ${s.file}`);
    const buffer = await ctx.decodeAudioData(await r.arrayBuffer());
    sounds.set(s.id, { id: s.id, name: s.name, url, buffer });
  }));
  return { manifest, sounds };
}
