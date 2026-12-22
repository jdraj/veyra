/**
 * Gemini's free tier limits requests per minute and per day, per model
 * (Google doesn't publish fixed numbers any more; AI Studio shows each
 * project's). A 429 says which limit ran out: its details name the quota
 * ("...PerDay..." or "...PerMinute...") and how long to wait. This turns that
 * into what Veyra should do, and remembers models whose daily limit is used up
 * so they aren't asked again until it resets (midnight Pacific time).
 */

export interface QuotaHit {
  kind: 'minute' | 'day';
  /** Seconds Google asks us to wait, when it says. */
  retryAfter: number | null;
}

/** Read a 429 error body (the `error` object) or its message. */
export function readQuota(error: unknown, message = ''): QuotaHit {
  const details: any[] = Array.isArray((error as any)?.details) ? (error as any).details : [];
  const ids: string[] = [];
  let retryAfter: number | null = null;
  for (const d of details) {
    for (const v of Array.isArray(d?.violations) ? d.violations : []) {
      if (typeof v?.quotaId === 'string') ids.push(v.quotaId);
      if (typeof v?.quotaMetric === 'string') ids.push(v.quotaMetric);
    }
    if (typeof d?.retryDelay === 'string') {
      const s = parseFloat(d.retryDelay);
      if (Number.isFinite(s)) retryAfter = s;
    }
  }
  const text = `${ids.join(' ')} ${message}`;
  const day = /per ?day|perday|daily/i.test(text);
  if (retryAfter === null) {
    const m = /retry in ([\d.]+)\s*s/i.exec(message);
    if (m) retryAfter = parseFloat(m[1]);
  }
  return { kind: day ? 'day' : 'minute', retryAfter };
}

/** When the daily limits next reset: the next midnight in Los Angeles, as a UTC timestamp. */
export function nextPacificMidnight(now = Date.now()): number {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const parts = Object.fromEntries(fmt.formatToParts(new Date(now)).map((p) => [p.type, p.value]));
  const h = Number(parts.hour) % 24, m = Number(parts.minute), s = Number(parts.second);
  const sinceMidnight = ((h * 60 + m) * 60 + s) * 1000 + (now % 1000);
  return now - sinceMidnight + 24 * 3600 * 1000;
}

/** Models whose daily limit is used up, until when (ms). */
const exhausted = new Map<string, number>();

export function markExhausted(model: string, now = Date.now()): void {
  exhausted.set(model, nextPacificMidnight(now));
}

export function isExhausted(model: string, now = Date.now()): boolean {
  const until = exhausted.get(model);
  if (until === undefined) return false;
  if (now >= until) { exhausted.delete(model); return false; }
  return true;
}

export function resetQuotaMemory(): void {
  exhausted.clear();
}

/** "4 PM" style local time for a message. */
export function localTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
