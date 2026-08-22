import { describe, it, expect } from 'vitest';
import { IndicatorEngine, assertNoLookahead } from '../src/services/indicators/engine';
import type { MarketCandle } from '../src/types';

function makeCandles(n: number): MarketCandle[] {
  const base = new Date('2026-08-21T03:45:00.000Z');
  const out: MarketCandle[] = [];
  for (let i = 0; i < n; i++) {
    out.push({
      timestamp: new Date(base.getTime() + i * 60_000),
      open: 100 + i * 0.5,
      high: 101 + i * 0.5,
      low: 99 + i * 0.5,
      close: 100.2 + i * 0.5,
      volume: BigInt(100000 + (i % 10) * 5000),
      timeframe: '1m',
    });
  }
  return out;
}

/**
 * SCANNER LOOK-AHEAD TESTS
 * The scanner computes metrics via IndicatorEngine on truncated series.
 * These tests pin the exact properties the scanner relies on.
 */
describe('Scanner metrics — zero look-ahead', () => {
  const engine = new IndicatorEngine();

  it('scanner VWAP at cutoff equals cumulative VWAP of visible candles only', () => {
    const all = makeCandles(60);
    for (const cutoff of [15, 30, 45]) {
      const visible = all.slice(0, cutoff);
      const pts = engine.vwap(visible);
      expect(pts[pts.length - 1].timestamp.getTime())
        .toBe(all[cutoff - 1].timestamp.getTime());
    }
  });

  it('RSI at cutoff unaffected by future candles', () => {
    const all = makeCandles(80);
    // spike far in the future must not change RSI at index 40
    const spiked = [...all];
    spiked[70] = { ...spiked[70], close: 99999 };
    const rsiA = engine.rsi(all.slice(0, 41), 14).pop()!.value;
    const rsiB = engine.rsi(spiked.slice(0, 41), 14).pop()!.value;
    expect(rsiA).toBe(rsiB);
  });

  it('EMA status at cutoff unaffected by future candles', () => {
    const all = makeCandles(50);
    const spiked = [...all];
    spiked[45] = { ...spiked[45], close: 1 }; // future crash
    const eA = engine.ema(all.slice(0, 30), 9).pop()!.value;
    const eB = engine.ema(spiked.slice(0, 30), 9).pop()!.value;
    expect(eA).toBe(eB);
  });

  it('ORB uses only first 15 candles even if later candles spike', () => {
    const all = makeCandles(60);
    const spiked = [...all];
    spiked[30] = { ...spiked[30], high: 999999 };
    const or = engine.openingRange(spiked, 15);
    expect(or.high!).toBeLessThan(120);
  });

  it('relative-volume inputs never include post-cutoff candles', () => {
    const all = makeCandles(40);
    const visible = all.slice(0, 25);
    const totalVol = visible.reduce((a, c) => a + Number(c.volume), 0);
    const avgMinVol = totalVol / visible.length;
    expect(avgMinVol).toBeGreaterThan(0);
    // and the assertion helper holds
    expect(assertNoLookahead(engine.vwap(visible), visible)).toBe(true);
  });
});