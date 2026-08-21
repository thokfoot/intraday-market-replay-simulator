import { describe, it, expect } from 'vitest';
import { IndicatorEngine, assertNoLookahead } from '../src/services/indicators/engine';
import type { MarketCandle } from '../types';

function makeCandles(n: number): MarketCandle[] {
  const out: MarketCandle[] = [];
  let price = 100;
  const base = new Date('2026-08-21T03:45:00.000Z'); // 09:15 IST
  for (let i = 0; i < n; i++) {
    price += ((i % 7) - 3) * 1.5;
    out.push({
      timestamp: new Date(base.getTime() + i * 60_000),
      open: price,
      high: price + 5,
      low: price - 5,
      close: price + 2,
      volume: BigInt(100000 + i * 10),
      timeframe: '1m',
    });
  }
  return out;
}

describe('IndicatorEngine — look-ahead bias protection', () => {
  const engine = new IndicatorEngine();

  it('VWAP at time T uses only candles <= T', () => {
    const all = makeCandles(60);
    // simulate replay cutoff at index 30
    const visible = all.slice(0, 31);
    const vwapFull = engine.vwap(visible);
    expect(vwapFull.length).toBe(31);
    expect(vwapFull[30].timestamp.getTime()).toBeLessThanOrEqual(all[30].timestamp.getTime());
  });

  it.each([9, 20, 21])('EMA%d output never exceeds last input timestamp', period => {
    const candles = makeCandles(80);
    const pts = engine.ema(candles, period);
    expect(assertNoLookahead(pts, candles)).toBe(true);
  });

  it('RSI14 output never exceeds last input timestamp', () => {
    const candles = makeCandles(50);
    const pts = engine.rsi(candles, 14);
    expect(pts.length).toBeGreaterThan(0);
    expect(assertNoLookahead(pts, candles)).toBe(true);
  });

  it('indicators computed on truncated series differ from full-series values at same point only if future data would leak', () => {
    // Deterministic check: VWAP is cumulative; value at index k must equal
    // VWAP computed on first k+1 candles (i.e., no future dependence)
    const all = makeCandles(40);
    const fullSeries = engine.vwap(all);
    for (const k of [5, 15, 25, 39]) {
      const partial = engine.vwap(all.slice(0, k + 1));
      expect(partial[k].value).toBeCloseTo(fullSeries[k].value, 10);
    }
  });

  it('SMA window does not include future closes', () => {
    const candles = makeCandles(30);
    const pts = engine.sma(candles, 5);
    // SMA at index 4 must be mean of closes[0..4]
    const expected =
      candles.slice(0, 5).reduce((a, c) => a + c.close, 0) / 5;
    expect(pts[0].value).toBeCloseTo(expected, 10);
  });

  it('opening range uses only first N minutes', () => {
    const candles = makeCandles(120); // 2 hours
    // spike the close far beyond OR window at index 100
    const spiked = [...candles];
    spiked[100] = { ...spiked[100], high: 999999 };
    const or = engine.openingRange(spiked, 15);
    expect(or.high).toBeLessThan(200);
  });
});
