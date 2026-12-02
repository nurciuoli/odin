import { describe, expect, it } from 'vitest'
import {
  CACHE_TTL_EXTENDED_MS,
  activeShare,
  cacheHitRate,
  cacheState,
  changeSplit,
  duration,
  fmt,
  money,
  spanText,
  tokenMix,
} from './sideStats'

const t = { input: 200, output: 33_100, cacheRead: 7_800_000, cacheWrite: 93_000 }

describe('cacheState', () => {
  const at = '2026-01-01T00:00:00.000Z'
  const base = Date.parse(at)
  it('is warm inside the TTL with time left', () => {
    expect(cacheState(at, base + 2 * 60_000, t)).toEqual({
      state: 'warm',
      sinceMs: 120_000,
      leftMs: 180_000,
    })
  })
  it('is cold past the TTL, and warm longer with the extended TTL', () => {
    expect(cacheState(at, base + 6 * 60_000, t).state).toBe('cold')
    expect(cacheState(at, base + 6 * 60_000, t, CACHE_TTL_EXTENDED_MS).state).toBe('warm')
  })
  it('is unknown without cache tokens or a time', () => {
    expect(cacheState(at, base, { ...t, cacheRead: 0, cacheWrite: 0 }).state).toBe('unknown')
    expect(cacheState(null, base, t).state).toBe('unknown')
  })
  it('words a span', () => {
    expect([spanText(45_000), spanText(190_000), spanText(3_900_000)]).toEqual([
      '45s',
      '3m 10s',
      '1h 5m',
    ])
  })
})

describe('sideStats', () => {
  it('formats numbers, durations and money', () => {
    expect([fmt(200), fmt(33_100), fmt(7_800_000)]).toEqual(['200', '33.1k', '7.8M'])
    expect([duration(null), duration(20_000), duration(7 * 60_000), duration(93 * 60_000)]).toEqual(
      ['—', '<1m', '7m', '1h 33m'],
    )
    expect([money(2.678), money(null)]).toEqual(['$2.68', '—'])
  })
  it('splits the token mix and finds the cache hit rate', () => {
    const mix = tokenMix(t)
    expect(mix.map(m => m.kind)).toEqual(['input', 'output', 'cacheRead', 'cacheWrite'])
    expect(mix.reduce((n, m) => n + m.pct, 0)).toBeCloseTo(100)
    expect(cacheHitRate(t)).toBeCloseTo(0.988, 3)
  })
  it('has no mix or hit rate before anything was sent', () => {
    const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
    expect(tokenMix(zero).every(m => m.pct === 0)).toBe(true)
    expect(cacheHitRate(zero)).toBeNull()
  })
  it('splits changes and active time', () => {
    expect(changeSplit(12, 5)?.added).toBeCloseTo(70.6, 1)
    expect(changeSplit(0, 0)).toBeNull()
    expect(activeShare(7 * 60_000, 93 * 60_000)).toBeCloseTo(0.075, 3)
    expect(activeShare(null, 1)).toBeNull()
    expect(activeShare(5, 0)).toBeNull()
  })
})
