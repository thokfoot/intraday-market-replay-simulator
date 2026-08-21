import type { MarketCandle } from '../../types';

/**
 * INDICATOR ENGINE
 *
 * LOOK-AHEAD BIAS PROTECTION: Every function computes strictly from the
 * candles passed in. The caller (replay API) must pass only candles with
 * timestamp <= replayDatetime. Indicators never fetch data themselves.
 */

export interface IndicatorPoint {
  timestamp: Date;
  value: number;
}

export class IndicatorEngine {
  vwap(candles: MarketCandle[]): IndicatorPoint[] {
    const points: IndicatorPoint[] = [];
    let cumPV = 0;
    let cumVol = 0;
    for (const c of candles) {
      const typical = (c.open + c.high + c.low + c.close) / 4;
      const vol = Number(c.volume);
      cumPV += typical * vol;
      cumVol += vol;
      points.push({
        timestamp: c.timestamp,
        value: cumVol > 0 ? cumPV / cumVol : typical,
      });
    }
    return points;
  }

  ema(candles: MarketCandle[], period: number): IndicatorPoint[] {
    if (candles.length < period) return [];
    const k = 2 / (period + 1);
    const points: IndicatorPoint[] = [];
    let ema = candles.slice(0, period).reduce((a, c) => a + c.close, 0) / period;
    points.push({ timestamp: candles[period - 1].timestamp, value: ema });
    for (let i = period; i < candles.length; i++) {
      ema = candles[i].close * k + ema * (1 - k);
      points.push({ timestamp: candles[i].timestamp, value: ema });
    }
    return points;
  }

  sma(candles: MarketCandle[], period: number): IndicatorPoint[] {
    if (candles.length < period) return [];
    const points: IndicatorPoint[] = [];
    let sum = 0;
    for (let i = 0; i < candles.length; i++) {
      sum += candles[i].close;
      if (i >= period) sum -= candles[i - period].close;
      if (i >= period - 1) {
        points.push({ timestamp: candles[i].timestamp, value: sum / period });
      }
    }
    return points;
  }

  rsi(candles: MarketCandle[], period = 14): IndicatorPoint[] {
    if (candles.length <= period) return [];
    const points: IndicatorPoint[] = [];

    let gainSum = 0;
    let lossSum = 0;
    for (let i = 1; i <= period; i++) {
      const diff = candles[i].close - candles[i - 1].close;
      if (diff >= 0) gainSum += diff;
      else lossSum -= diff;
    }
    let avgGain = gainSum / period;
    let avgLoss = lossSum / period;

    const pushRsi = (ts: Date) => {
      const rs = avgLoss === 0 ? Infinity : avgGain / avgLoss;
      const rsiVal = avgLoss === 0 ? 100 : 100 - 100 / (1 + rs);
      points.push({ timestamp: ts, value: rsiVal });
    };

    pushRsi(candles[period].timestamp);

    for (let i = period + 1; i < candles.length; i++) {
      const diff = candles[i].close - candles[i - 1].close;
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? -diff : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      pushRsi(candles[i].timestamp);
    }
    return points;
  }

  volumeSma(candles: MarketCandle[], period = 20): IndicatorPoint[] {
    const volCandles = candles.map(c => ({ ...c, close: Number(c.volume) }));
    return this.sma(volCandles as MarketCandle[], period);
  }

  /** Opening Range Breakout levels: first N minutes high/low */
  openingRange(candles: MarketCandle[], minutes = 15): { high: number | null; low: number | null } {
    if (candles.length === 0) return { high: null, low: null };
    const sessionOpen = new Date(candles[0].timestamp);
    const orEnd = new Date(sessionOpen.getTime() + minutes * 60 * 1000);
    const range = candles.filter(c => c.timestamp < orEnd);
    if (range.length === 0) return { high: null, low: null };
    return {
      high: Math.max(...range.map(c => c.high)),
      low: Math.min(...range.map(c => c.low)),
    };
  }

  previousDayLevels(prevDayCandles: MarketCandle[]): { high: number | null; low: number | null; close: number | null } {
    if (prevDayCandles.length === 0) return { high: null, low: null, close: null };
    return {
      high: Math.max(...prevDayCandles.map(c => c.high)),
      low: Math.min(...prevDayCandles.map(c => c.low)),
      close: prevDayCandles[prevDayCandles.length - 1].close,
    };
  }

  pivots(prevDayCandles: MarketCandle[]): Record<string, number> | null {
    const pd = this.previousDayLevels(prevDayCandles);
    if (pd.high === null || pd.low === null || pd.close === null) return null;
    const pp = (pd.high + pd.low + pd.close) / 3;
    return {
      PP: pp,
      R1: 2 * pp - pd.low,
      S1: 2 * pp - pd.high,
      R2: pp + (pd.high - pd.low),
      S2: pp - (pd.high - pd.low),
      R3: pd.high + 2 * (pp - pd.low),
      S3: pd.low - 2 * (pd.high - pp),
    };
  }
}

/**
 * Deterministic indicator check used by tests: verify no output timestamp
 * exceeds the last input candle timestamp.
 */
export function assertNoLookahead(points: IndicatorPoint[], candles: MarketCandle[]): boolean {
  if (points.length === 0 || candles.length === 0) return true;
  const maxInput = Math.max(...candles.map(c => c.timestamp.getTime()));
  return points.every(p => p.timestamp.getTime() <= maxInput);
}