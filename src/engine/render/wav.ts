/** Writing audio to a WAV file (PCM, 16 or 24 bit). */

export type BitDepth = 16 | 24;

/**
 * Encode channels of float samples (-1..1) as a WAV file. 16-bit files get
 * TPDF dither, which turns the rounding error of the last bit into a faint,
 * even hiss instead of distortion on quiet fades.
 */
export function encodeWav(channels: Float32Array[], sampleRate: number, bits: BitDepth, seed = 1): ArrayBuffer {
  const n = channels[0]?.length ?? 0;
  const ch = channels.length;
  const bytes = bits / 8;
  const dataLen = n * ch * bytes;
  const buf = new ArrayBuffer(44 + dataLen);
  const v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + dataLen, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * ch * bytes, true); v.setUint16(32, ch * bytes, true); v.setUint16(34, bits, true);
  str(36, 'data'); v.setUint32(40, dataLen, true);

  let s = seed >>> 0 || 1;
  const rand = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 0x100000000; };
  const max = bits === 16 ? 32767 : 8388607;
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      let x = channels[c][i] * max;
      if (bits === 16) x += rand() - rand(); // TPDF dither, +-1 LSB
      const q = Math.max(-max - 1, Math.min(max, Math.round(x)));
      if (bits === 16) v.setInt16(o, q, true);
      else { v.setUint8(o, q & 0xff); v.setUint8(o + 1, (q >> 8) & 0xff); v.setUint8(o + 2, (q >> 16) & 0xff); }
      o += bytes;
    }
  }
  return buf;
}

/** Peak level in dBFS across all channels. */
export function peakDb(channels: Float32Array[]): number {
  let p = 0;
  for (const d of channels) for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > p) p = a; }
  return p > 0 ? 20 * Math.log10(p) : -Infinity;
}
