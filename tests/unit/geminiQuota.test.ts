import { describe, expect, it } from 'vitest';
import { isExhausted, markExhausted, nextPacificMidnight, readQuota, resetQuotaMemory } from '../../electron/geminiQuota';
import { resolveModel } from '../../src/ai/assistant';

describe('reading a Gemini 429', () => {
  it('tells a daily limit from a per-minute one, with the wait', () => {
    const day = readQuota({ details: [
      { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests', quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] },
      { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '41s' },
    ] }, 'You exceeded your current quota.');
    expect(day).toEqual({ kind: 'day', retryAfter: 41 });
    const minute = readQuota({ details: [{ violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }] }, { retryDelay: '12.5s' }] });
    expect(minute).toEqual({ kind: 'minute', retryAfter: 12.5 });
  });
  it('falls back to the message when there are no details', () => {
    expect(readQuota(undefined, 'Quota exceeded. Please retry in 7.2s.')).toEqual({ kind: 'minute', retryAfter: 7.2 });
  });
});

describe('daily limits', () => {
  it('reset at the next midnight in California', () => {
    // 22 Dec 2026, 06:20 UTC = 21 Dec 22:20 in Los Angeles (PST, UTC-8): resets at 22 Dec 08:00 UTC.
    expect(new Date(nextPacificMidnight(Date.UTC(2026, 11, 22, 6, 20))).toISOString()).toBe('2026-12-22T08:00:00.000Z');
  });
  it('a used-up model is skipped until then', () => {
    resetQuotaMemory();
    const now = Date.UTC(2026, 11, 22, 6, 20);
    markExhausted('gemini-flash-latest', now);
    expect(isExhausted('gemini-flash-latest', now + 3600_000)).toBe(true);
    expect(isExhausted('gemini-flash-lite-latest', now)).toBe(false);
    expect(isExhausted('gemini-flash-latest', Date.UTC(2026, 11, 22, 8, 0, 1))).toBe(false);
  });
});

describe('Gemini Auto saves Flash for writing music', () => {
  it('uses Flash Lite for mix checks and vocals', () => {
    expect(resolveModel('auto-gemini', 'Check my mix: listen to it and fix the biggest problems.')).toBe('gemini-flash-lite-latest');
    expect(resolveModel('auto-gemini', 'Build a vocal chain for my recording')).toBe('gemini-flash-lite-latest');
    expect(resolveModel('auto-claude', 'Check my mix')).toBe('claude-sonnet-5-5');
  });
});
