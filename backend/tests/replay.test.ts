import { describe, it, expect } from 'vitest';
import { ReplayEngine } from '../src/services/replay/engine.ts';
import { DataQualityEngine, TradingCalendar } from '../src/services/data-quality/engine.ts';
import type { MarketCandle } from '../types';

function makeCandles(n: number): MarketCandle[] {
  const base = new Date('2026-08-21T03:45:00.000Z');
  const out: MarketCandle[] = [];
  for (let i = 0; i < n; i++) {
    out.push({
      timestamp: new Date(base.getTime() + i * 60_000),
      open: 100 + i,
      high: 101 + i,
      low: 99 + i,
      close: 100.5 + i,
      volume: BigInt(10000 + i),
      timeframe: '1m',
    });
  }
  return out;
}

describe('ReplayEngine — future-data cutoff (CRITICAL)', () => {
  const engine = new ReplayEngine();

  it('aggregateCandles never emits a bucket beyond the last visible candle', () => {
    const candles = makeCandles(63); // ends at 10:17 IST
    const agg = engine.aggregateCandles(candles, 5);
    const maxTs = Math.max(...candles.map(c => c.timestamp.getTime()));
    expect(agg.every(c => c.timestamp.getTime() <= maxTs)).toBe(true);
  });

  it('aggregation math is correct (OHLCV of buckets)', () => {
    const candles = makeCandles(10);
    const agg = engine.aggregateCandles(candles, 5);
    expect(agg.length).toBe(2);
    expect(agg[0].open).toBe(100);
    expect(agg[0].high).toBe(Math.max(...candles.slice(0, 5).map(c => c.high)));
    expect(agg[0].low).toBe(Math.min(...candles.slice(0, 5).map(c => c.low)));
    expect(agg[0].close).toBe(candles[4].close);
    expect(Number(agg[0].volume)).toBe(
      candles.slice(0, 5).reduce((a, c) => a + Number(c.volume), 0)
    );
  });

  it('partial final bucket uses only available candles', () => {
    const candles = makeCandles(7); // 1 full 5m bucket + partial
    const agg = engine.aggregateCandles(candles, 5);
    expect(agg.length).toBe(2);
    expect(agg[1].close).toBe(candles[6].close);
  });
});

describe('DataQualityEngine — completeness rules', () => {
  // Direct unit-level checks of the pure validation logic paths via reflection-free testing:
  // We test the class methods through the public validateSession in integration tests.
  // Here we verify helper semantics.

  it('expected candle count for NSE session = 375', () => {
    const cal = new TradingCalendar();
    const start = new Date('2026-08-21T03:45:00.000Z');
    const end = new Date('2026-08-21T09:59:00.000Z');
    expect(cal.calculateExpectedCandles(start, end, 1)).toBe(375);
  });
});

describe('Determinism', () => {
  it('same inputs → same aggregation output', () => {
    const e = new ReplayEngine();
    const candles = makeCandles(120);
    expect(e.aggregateCandles(candles, 15)).toEqual(e.aggregateCandles(candles, 15));
  });
});
