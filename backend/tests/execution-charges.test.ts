import { describe, it, expect } from 'vitest';
import { ExecutionEngine } from '../src/services/trading/execution';
import { ChargesEngine } from '../src/services/trading/charges';
import { ExecutionModel } from '../src/types';
import type { MarketCandle } from '../types';

function candle(open: number, high: number, low: number, close: number): MarketCandle {
  return {
    timestamp: new Date('2026-08-21T05:00:00.000Z'),
    open,
    high,
    low,
    close,
    volume: BigInt(100000),
    timeframe: '1m',
  };
}

describe('Order Execution — deterministic rules', () => {
  it('market order fills exactly at candle close', () => {
    const e = new ExecutionEngine();
    const r = e.marketFill(123.45);
    expect(r.filled).toBe(true);
    expect(r.fillPrice).toBe(123.45);
  });

  it('limit buy fills when low touches limit, at min(limit, open)', () => {
    const e = new ExecutionEngine();
    expect(e.limitFill('BUY', 98, candle(100, 105, 95, 102)).filled).toBe(true);
    expect(e.limitFill('BUY', 98, candle(100, 105, 99, 102)).filled).toBe(false);
    // gap-down open below limit -> better fill
    expect(e.limitFill('BUY', 98, candle(96, 106, 94, 104)).fillPrice).toBe(96);
  });

  it('stop sell triggers when low crosses stop', () => {
    const e = new ExecutionEngine();
    expect(e.stopFill('SELL', 97, candle(100, 101, 96, 98)).filled).toBe(true);
    expect(e.stopFill('SELL', 90, candle(100, 101, 96, 98)).filled).toBe(false);
  });
});

describe('SL/Target ambiguity — deterministic worst-case default', () => {
  const ambiguousCandle = candle(100, 112, 94, 108); // both SL=95 and Target=110 inside

  it('CONSERVATIVE (default): LONG assumes SL hit when both touched', () => {
    const e = new ExecutionEngine(ExecutionModel.CONSERVATIVE);
    const r = e.checkSlTarget('LONG', 100, 95, 110, ambiguousCandle);
    expect(r.stopLossHit).toBe(true);
    expect(r.targetHit).toBe(true);
    expect(r.ambiguous).toBe(true);
    expect(r.exitPrice).toBe(95);
  });

  it('OPTIMISTIC: assumes target hit', () => {
    const e = new ExecutionEngine(ExecutionModel.OPTIMISTIC);
    const r = e.checkSlTarget('LONG', 100, 95, 110, ambiguousCandle);
    expect(r.exitPrice).toBe(110);
  });

  it('SHORT conservative also assumes SL', () => {
    const e = new ExecutionEngine(ExecutionModel.CONSERVATIVE);
    const r = e.checkSlTarget('SHORT', 100, 105, 90, candle(100, 106, 88, 92));
    expect(r.exitPrice).toBe(105);
    expect(r.ambiguous).toBe(true);
  });

  it('no ambiguity when only SL touched', () => {
    const e = new ExecutionEngine();
    const r = e.checkSlTarget('LONG', 100, 95, 110, candle(100, 103, 94, 96));
    expect(r.stopLossHit).toBe(true);
    expect(r.targetHit).toBe(false);
    expect(r.ambiguous).toBe(false);
    expect(r.exitPrice).toBe(95);
  });

  it('determinism: identical inputs produce identical outputs', () => {
    const a = new ExecutionEngine().checkSlTarget('LONG', 100, 95, 110, ambiguousCandle);
    const b = new ExecutionEngine().checkSlTarget('LONG', 100, 95, 110, ambiguousCandle);
    expect(a).toEqual(b);
  });
});

describe('Charges engine', () => {
  it('zero-charges mode returns all zeros', async () => {
    const c = new ChargesEngine();
    const r = await c.calculate({
      segment: 'INTRADAY_EQ',
      buyValue: 100000,
      sellValue: 101000,
      quantity: 10,
      zeroCharges: true,
    });
    expect(r.total).toBe(0);
  });

  it('computes positive total with expected components', async () => {
    const c = new ChargesEngine();
    const r = await c.calculate({
      segment: 'INTRADAY_EQ',
      buyValue: 250000,
      sellValue: 251000,
      quantity: 100,
    });
    expect(r.brokerage).toBeGreaterThanOrEqual(0);
    expect(r.stt).toBeGreaterThan(0);
    expect(r.gst).toBeGreaterThan(0);
    expect(r.total).toBeCloseTo(
      r.brokerage + r.stt + r.exchangeCharges + r.sebiCharges + r.stampDuty + r.gst,
      2
    );
  });

  it('brokerage capped per order', async () => {
    const c = new ChargesEngine();
    const small = await c.calculate({ segment: 'INTRADAY_EQ', buyValue: 5000, sellValue: 5000, quantity: 5 });
    const huge = await c.calculate({ segment: 'INTRADAY_EQ', buyValue: 5000000, sellValue: 5000000, quantity: 1000 });
    // flat cap ₹20/order → max ₹40 total brokerage regardless of size
    expect(small.brokerage).toBeLessThanOrEqual(40.01);
    expect(huge.brokerage).toBeLessThanOrEqual(40.01);
  });
});
