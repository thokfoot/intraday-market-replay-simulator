import { PrismaClient } from '@prisma/client';
import { IndicatorEngine, assertNoLookahead } from '../indicators/engine';
import type { MarketCandle } from '../../types';

const prisma = new PrismaClient();
const indicators = new IndicatorEngine();

export interface ScannerRow {
  symbol: string;
  name: string;
  exchange: string;
  instrumentType: string;
  currency: string;
  ltp: number;
  changePct: number | null;
  volume: number;
  relVolume: number | null;
  vwap: number | null;
  distFromVwapPct: number | null;
  ema9AboveEma20: boolean | null;
  rsi14: number | null;
  dayHigh: number;
  dayLow: number;
  newDayHigh: boolean;
  newDayLow: boolean;
  orbBreakout: 'UP' | 'DOWN' | null;
  volumeSurge: boolean;
}

/**
 * HISTORICAL MARKET SCANNER
 *
 * Scans all instruments that have a VERIFIED COMPLETE session on the replay
 * date for the given market. Every metric is computed strictly from candles
 * with timestamp <= cutoff (the authoritative server-side replay time).
 * The scanner can never see the future because it reads through the same
 * enforced query path as the chart.
 */
export async function scanMarketAtTime(
  market: 'INDIA' | 'USA',
  date: Date,
  cutoff: Date,
  limit = 50
): Promise<{ scannedAt: Date; rows: ScannerRow[] }> {
  const sessions = await prisma.tradingSession.findMany({
    where: { status: 'COMPLETE', date, instrument: { market, isActive: true } },
    include: { instrument: true },
    take: limit,
  });

  const rows: ScannerRow[] = [];

  for (const s of sessions) {
    // CUTOFF ENFORCED HERE — same pattern as replay candle retrieval
    const candleRows = await prisma.marketCandle.findMany({
      where: { sessionId: s.id, timeframe: '1m', timestamp: { lte: cutoff } },
      orderBy: { timestamp: 'asc' },
    });
    if (candleRows.length === 0) continue;

    const candles: MarketCandle[] = candleRows.map(c => ({
      timestamp: c.timestamp,
      open: Number(c.open),
      high: Number(c.high),
      low: Number(c.low),
      close: Number(c.close),
      volume: c.volume,
      timeframe: '1m',
    }));

    const last = candles[candles.length - 1];
    const dayOpen = candles[0].open;
    const dayHigh = Math.max(...candles.map(c => c.high));
    const dayLow = Math.min(...candles.map(c => c.low));
    const totalVol = candles.reduce((a, c) => a + Number(c.volume), 0);

    const vwapPts = indicators.vwap(candles);
    const vwapNow = vwapPts.length ? vwapPts[vwapPts.length - 1].value : null;

    const ema9Pts = indicators.ema(candles, 9);
    const ema20Pts = indicators.ema(candles, 20);
    const ema9Now = ema9Pts.length ? ema9Pts[ema9Pts.length - 1].value : null;
    const ema20Now = ema20Pts.length ? ema20Pts[ema20Pts.length - 1].value : null;

    const rsiPts = indicators.rsi(candles, 14);
    const rsiNow = rsiPts.length ? rsiPts[rsiPts.length - 1].value : null;

    // Relative volume vs average full minute count so far
    const avgMinVol = candles.length > 0 ? totalVol / candles.length : 0;
    const relVolume = avgMinVol > 0 ? Number(last.volume) / avgMinVol : null;

    // ORB (first 15 minutes)
    const orEndIdx = Math.min(15, candles.length);
    const orHigh = Math.max(...candles.slice(0, orEndIdx).map(c => c.high));
    const orLow = Math.min(...candles.slice(0, orEndIdx).map(c => c.low));
    let orbBreakout: 'UP' | 'DOWN' | null = null;
    if (candles.length > 15) {
      if (last.close > orHigh) orbBreakout = 'UP';
      else if (last.close < orLow) orbBreakout = 'DOWN';
    }

    // Defensive look-ahead assertion (belt & braces; tested in CI)
    if (!assertNoLookahead(vwapPts, candles)) throw new Error('Scanner VWAP lookahead violation');

    rows.push({
      symbol: s.instrument.symbol,
      name: s.instrument.name,
      exchange: s.instrument.exchange,
      instrumentType: s.instrument.instrumentType,
      currency: s.instrument.currency,
      ltp: last.close,
      changePct: dayOpen > 0 ? ((last.close - dayOpen) / dayOpen) * 100 : null,
      volume: totalVol,
      relVolume: relVolume !== null ? Math.round(relVolume * 100) / 100 : null,
      vwap: vwapNow !== null ? Math.round(vwapNow * 100) / 100 : null,
      distFromVwapPct:
        vwapNow !== null && vwapNow > 0
          ? Math.round(((last.close - vwapNow) / vwapNow) * 10000) / 100
          : null,
      ema9AboveEma20: ema9Now !== null && ema20Now !== null ? ema9Now > ema20Now : null,
      rsi14: rsiNow !== null ? Math.round(rsiNow * 10) / 10 : null,
      dayHigh,
      dayLow,
      newDayHigh: last.close >= dayHigh,
      newDayLow: last.close <= dayLow,
      orbBreakout,
      volumeSurge: relVolume !== null && relVolume >= 2,
    });
  }

  return { scannedAt: cutoff, rows };
}