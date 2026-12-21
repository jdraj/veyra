import { Mp3Encoder } from '@breezystack/lamejs';

/**
 * Encoding a render as MP3 (constant bit rate, stereo), with LAME compiled to
 * JavaScript. Long songs are encoded in slices, yielding between them, so the
 * app stays responsive and can show progress.
 */

export const MP3_BITRATES = [320, 256, 192, 128] as const;
export type Mp3Bitrate = (typeof MP3_BITRATES)[number];

const BLOCK = 1152 * 40; // whole MP3 frames per slice

/** Float -1..1 to 16-bit, with TPDF dither (as for 16-bit WAV). */
function toInt16(src: Float32Array, from: number, to: number, rand: () => number): Int16Array {
  const out = new Int16Array(to - from);
  for (let i = from; i < to; i++) {
    const x = src[i] * 32767 + rand() - rand();
    out[i - from] = Math.max(-32768, Math.min(32767, Math.round(x)));
  }
  return out;
}

export async function encodeMp3(
  channels: Float32Array[],
  sampleRate: number,
  kbps: Mp3Bitrate,
  onProgress?: (fraction: number) => void,
): Promise<Uint8Array> {
  const left = channels[0];
  const right = channels[1] ?? channels[0];
  const enc = new Mp3Encoder(2, sampleRate, kbps);
  const parts: Uint8Array[] = [];
  let s = 1;
  const rand = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 0x100000000; };
  for (let i = 0; i < left.length; i += BLOCK) {
    const end = Math.min(left.length, i + BLOCK);
    const out = enc.encodeBuffer(toInt16(left, i, end, rand), toInt16(right, i, end, rand));
    if (out.length) parts.push(out.slice());
    onProgress?.(end / left.length);
    if ((i / BLOCK) % 8 === 7) await new Promise((r) => setTimeout(r, 0));
  }
  const tail = enc.flush();
  if (tail.length) parts.push(tail.slice());
  const total = parts.reduce((n, p) => n + p.length, 0);
  const mp3 = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { mp3.set(p, o); o += p.length; }
  return mp3;
}
