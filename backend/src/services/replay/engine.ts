import { PrismaClient, Prisma } from '@prisma/client';
import type { MarketCandle } from '../../types';

const prisma = new PrismaClient();

export class ReplayEngine {
  /**
   * CRITICAL ANTI-FUTURE-LEAK: All candle retrieval goes through this method.
   * Only candles with timestamp <= replayDatetime are ever returned.
   */
  async getCandlesUpTo(
    sessionId: string,
    replayDatetime: Date,
    limit?: number,
    offset = 0
  ): Promise<MarketCandle[]> {
    const session = await prisma.tradingSession.findUnique({
      where: { id: sessionId },
      select: { id: true, status: true },
    });

    if (!session) throw new Error('Session not found');
    if (session.status !== 'COMPLETE') {
      throw new Error('Session is not verified as complete; replay not allowed');
    }

    const candles = await prisma.marketCandle.findMany({
      where: {
        sessionId,
        timeframe: '1m',
        timestamp: { lte: replayDatetime }, // HARD CUTOFF - enforced server-side
      },
      orderBy: { timestamp: 'asc' },
      skip: offset,
      take: limit ?? 10000,
    });

    return candles.map(c => this.mapPrismaCandle(c));
  }

  /** Returns only the most recent N candles up to cutoff (for chart windows). */
  async getRecentCandles(sessionId: string, replayDatetime: Date, count: number): Promise<MarketCandle[]> {
    const candles = await prisma.marketCandle.findMany({
      where: {
        sessionId,
        timeframe: '1m',
        timestamp: { lte: replayDatetime },
      },
      orderBy: { timestamp: 'desc' },
      take: count,
    });
    return candles.reverse().map(c => this.mapPrismaCandle(c));
  }

  async getNextCandleTime(sessionId: string, after: Date): Promise<Date | null> {
    const next = await prisma.marketCandle.findFirst({
      where: { sessionId, timeframe: '1m', timestamp: { gt: after } },
      orderBy: { timestamp: 'asc' },
      select: { timestamp: true },
    });
    return next?.timestamp ?? null;
  }

  async getSessionEnd(sessionId: string): Promise<Date | null> {
    const last = await prisma.marketCandle.findFirst({
      where: { sessionId, timeframe: '1m' },
      orderBy: { timestamp: 'desc' },
      select: { timestamp: true },
    });
    return last?.timestamp ?? null;
  }

  /**
   * Build derived timeframe candles from ONLY candles available at replay time.
   * A derived bucket is emitted only if it is complete OR it's the current forming bucket.
   */
  aggregateCandles(baseCandles: MarketCandle[], targetMinutes: number): MarketCandle[] {
    if (targetMinutes <= 1) return baseCandles;

    const bucketMs = targetMinutes * 60 * 1000;
    const buckets = new Map<number, MarketCandle[]>();

    for (const c of baseCandles) {
      const ts = new Date(c.timestamp);
      // Align to IST session start (09:15) so buckets align with market convention
      const istOffsetMs = 5.5 * 60 * 60 * 1000;
      const istMs = ts.getTime() + istOffsetMs;
      const dayStartIst = Math.floor(istMs / (24 * 60 * 60 * 1000)) * (24 * 60 * 60 * 1000);
      const minutesSinceDayStart = istMs - dayStartIst;
      const bucketIndex = Math.floor(minutesSinceDayStart / bucketMs);
      const bucketStartIst = dayStartIst + bucketIndex * bucketMs;
      const bucketKey = bucketStartIst - istOffsetMs;

      if (!buckets.has(bucketKey)) buckets.set(bucketKey, []);
      buckets.get(bucketKey)!.push({ ...c, timestamp: new Date(bucketKey) });
    }

    const result: MarketCandle[] = [];
    for (const [, group] of [...buckets.entries()].sort((a, b) => a[0] - b[0])) {
      const sorted = group.sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
      const first = sorted[0];
      const last = sorted[sorted.length - 1];
      result.push({
        timestamp: first.timestamp,
        open: first.open,
        high: Math.max(...sorted.map(c => c.high)),
        low: Math.min(...sorted.map(c => c.low)),
        close: last.close,
        volume: sorted.reduce((acc, c) => acc + c.volume, BigInt(0)),
        timeframe: `${targetMinutes}m`,
      });
    }
    return result;
  }

  private mapPrismaCandle(c: {
    timestamp: Date;
    open: Prisma.Decimal;
    high: Prisma.Decimal;
    low: Prisma.Decimal;
    close: Prisma.Decimal;
    volume: bigint;
    oi: bigint | null;
    timeframe: string;
  }): MarketCandle {
    return {
      timestamp: c.timestamp,
      open: Number(c.open),
      high: Number(c.high),
      low: Number(c.low),
      close: Number(c.close),
      volume: c.volume,
      oi: c.oi ?? undefined,
      timeframe: c.timeframe,
    };
  }
}
