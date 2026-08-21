/**
 * AUTOMATIC DATA INGESTION PIPELINE
 *
 * 1. discover completed trading days (from calendar)
 * 2. download raw data via configured MarketDataProvider
 * 3. store raw payload (immutable)
 * 4. normalize into market_candles
 * 5. run DataQualityEngine validation
 * 6. mark COMPLETE only when validation passes 100%
 *
 * NEVER publishes an incomplete session.
 */
import { PrismaClient } from '@prisma/client';
import { createHash } from 'crypto';
import { TradingCalendar, DataQualityEngine } from '../src/services/data-quality/engine';
import { FileMarketDataProvider } from '../src/services/market-data/providers/base.provider';

const prisma = new PrismaClient();

export async function ingestDay(opts: {
  instrumentId: string;
  symbol: string;
  date: Date;
  providerType: 'dhan' | 'file';
  dataPath?: string;
}) {
  const calendar = new TradingCalendar();
  const engine = new DataQualityEngine();
  const provider =
    opts.providerType === 'file'
      ? new FileMarketDataProvider(opts.dataPath ?? './data/raw')
      : null;

  if (!provider) throw new Error('Only file provider supported in this MVP ingest script; wire DhanMarketDataProvider for live ingestion.');

  const istStart = new Date(opts.date);
  istStart.setUTCHours(3, 45, 0, 0); // 09:15 IST
  const istEnd = new Date(opts.date);
  istEnd.setUTCHours(9, 59, 0, 0); // last minute candle of 15:30 close

  // 1. verify trading day
  const isTradingDay = await calendar.isTradingDay('NSE', opts.date);
  if (!isTradingDay) {
    console.log(JSON.stringify({ level: 'info', msg: `${opts.date.toISOString()} not a trading day; skipping.` }));
    return { skipped: true };
  }

  // 2. download
  let candles;
  try {
    candles = await provider.getHistoricalData({
      instrumentId: opts.symbol,
      from: istStart,
      to: istEnd,
      timeframe: '1m',
    });
  } catch (e) {
    // DATA FETCH FAILED: do NOT create a partial session
    console.error(JSON.stringify({ level: 'error', msg: `Data fetch failed for ${opts.symbol} ${opts.date}: ${(e as Error).message}` }));
    return { failed: true };
  }

  // 3. store raw immutable blob
  const rawJson = JSON.stringify(candles);
  const hash = createHash('sha256').update(rawJson).digest('hex');

  const existing = await prisma.tradingSession.findFirst({
    where: { instrumentId: opts.instrumentId, date: opts.date },
  });

  const session = existing
    ? await prisma.tradingSession.update({
        where: { id: existing.id },
        data: {
          status: 'PENDING',
          dataDownloadedAt: new Date(),
          rawDataHash: hash,
          actualCandles: candles.length,
        },
      })
    : await prisma.tradingSession.create({
        data: {
          instrumentId: opts.instrumentId,
          date: opts.date,
          startTime: istStart,
          endTime: istEnd,
          status: 'PENDING',
          expectedCandles: calendar.calculateExpectedCandles(istStart, istEnd, 1),
          actualCandles: candles.length,
          dataProvider: opts.providerType === 'file' ? 'FILE' : 'DHAN',
          dataDownloadedAt: new Date(),
          rawDataHash: hash,
        },
      });

  // 4. normalize (idempotent replace of normalized layer; raw preserved separately)
  await prisma.marketCandle.deleteMany({ where: { sessionId: session.id } });
  if (candles.length > 0) {
    await prisma.marketCandle.createMany({
      data: candles.map(c => ({
        instrumentId: opts.instrumentId,
        sessionId: session.id,
        timestamp: c.timestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
        oi: c.oi ?? null,
        timeframe: '1m',
      })),
    });
  }

  // 5./6./7. validate & publish decision
  const report = await engine.validateSession(session.id);
  console.log(
    JSON.stringify({
      level: 'info',
      msg: 'session validated',
      sessionId: session.id,
      score: report.score,
      status: report.status,
    })
  );

  return { sessionId: session.id, qualityScore: report.score, status: report.status };
}

// CLI usage: tsx scripts/ingest.ts <symbol> <YYYY-MM-DD>
if (process.argv[1] && process.argv[1].includes('ingest')) {
  const [symbol, dateArg] = process.argv.slice(2);
  if (!symbol || !dateArg) {
    console.error('Usage: tsx scripts/ingest.ts <SYMBOL> <YYYY-MM-DD>');
    process.exit(1);
  }
  (async () => {
    const inst = await prisma.instrument.findUnique({ where: { symbol } });
    if (!inst) throw new Error(`Instrument ${symbol} not found`);
    const result = await ingestDay({
      instrumentId: inst.id,
      symbol,
      date: new Date(dateArg),
      providerType: 'file',
      dataPath: process.env.DATA_DIR ?? './data/raw',
    });
    console.log(JSON.stringify(result, null, 2));
    await prisma.$disconnect();
  })();
}