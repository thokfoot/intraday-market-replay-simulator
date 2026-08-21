import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

/**
 * Deterministic synthetic dataset generator — FOR DEVELOPMENT/TESTING ONLY.
 * Clearly marked as SYNTHETIC in metadata; production deployments must use
 * real provider data (DhanHQ) via the ingestion pipeline.
 *
 * Generates a full NSE session (09:15–15:29, 375 one-minute candles).
 */
function mulberry32(seed: number) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function main() {
  console.log('Seeding database...');

  // Instruments
  const nifty = await prisma.instrument.upsert({
    where: { symbol: 'NIFTY' },
    update: {},
    create: {
      symbol: 'NIFTY',
      name: 'Nifty 50 Index',
      exchange: 'NSE',
      segment: 'INDEX',
      lotSize: 25,
      tickSize: 0.05,
      isActive: true,
    },
  });
  const banknifty = await prisma.instrument.upsert({
    where: { symbol: 'BANKNIFTY' },
    update: {},
    create: {
      symbol: 'BANKNIFTY',
      name: 'Nifty Bank Index',
      exchange: 'NSE',
      segment: 'INDEX',
      lotSize: 15,
      tickSize: 0.05,
      isActive: true,
    },
  });

  // Default broker profile
  await prisma.brokerProfile.upsert({
    where: { name: 'discount-intraday-default' },
    update: {},
    create: {
      name: 'discount-intraday-default',
      description: 'Typical discount broker intraday equity profile (configurable)',
      brokerage: {
        brokerageFlatPerOrder: 20,
        brokeragePct: 0.0003,
        sttSellPct: 0.00025,
        exchangeTxnPct: 0.0000297,
        sebiFlatPerCr: 10,
        stampBuyPct: 0.00003,
        gstPct: 0.18,
      },
      isDefault: true,
    },
  });

  // Generate sessions for recent weekdays
  const dates: string[] = [];
  const cursor = new Date();
  while (dates.length < 5) {
    cursor.setDate(cursor.getDate() - 1);
    const dow = cursor.getDay();
    if (dow !== 0 && dow !== 6) {
      dates.push(cursor.toISOString().split('T')[0]);
    }
  }

  for (let d = 0; d < dates.length; d++) {
    const dateStr = dates[d];
    await seedSession(nifty.id, dateStr, 25000 + d * 120, 1000 + d);
    await seedSession(banknifty.id, dateStr, 55000 + d * 300, 2000 + d);
  }

  console.log('Seed complete.');
}

async function seedSession(instrumentId: string, dateStr: string, basePrice: number, seedOffset: number) {
  const existing = await prisma.tradingSession.findFirst({
    where: { instrumentId, date: new Date(dateStr) },
  });
  if (existing) {
    console.log(`Session ${dateStr} exists; skipping.`);
    return;
  }

  const sessionDate = new Date(`${dateStr}T00:00:00.000Z`);
  // IST session 09:15–15:30 => UTC 03:45–10:00
  const startUtc = new Date(`${dateStr}T03:45:00.000Z`);
  const endUtc = new Date(`${dateStr}T09:59:00.000Z`); // last 1m candle opens 15:29 IST

  const expectedCandles = 375;
  const rand = mulberry32(seedOffset);

  const candles: {
    timestamp: Date;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: bigint;
  }[] = [];

  let price = basePrice;
  let ts = new Date(startUtc);
  for (let i = 0; i < expectedCandles; i++) {
    const open = price;
    const drift = (rand() - 0.5) * basePrice * 0.0015;
    const close = open + drift;
    const high = Math.max(open, close) + rand() * basePrice * 0.0006;
    const low = Math.min(open, close) - rand() * basePrice * 0.0006;
    const volume = BigInt(Math.floor(50000 + rand() * 200000));
    candles.push({ timestamp: new Date(ts), open, high, low, close, volume });
    price = close;
    ts = new Date(ts.getTime() + 60_000);
  }

  const session = await prisma.tradingSession.create({
    data: {
      instrumentId,
      date: sessionDate,
      startTime: startUtc,
      endTime: endUtc,
      timezone: 'Asia/Kolkata',
      status: 'PENDING',
      expectedCandles,
      actualCandles: candles.length,
      dataProvider: 'SYNTHETIC-DEV-GENERATOR',
      rawDataHash: `synthetic-${seedOffset}-${dateStr}`,
    },
  });

  await prisma.marketCandle.createMany({
    data: candles.map(c => ({
      instrumentId,
      sessionId: session.id,
      timestamp: c.timestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
      timeframe: '1m',
      isRaw: false,
    })),
  });

  console.log(`Seeded ${instrumentId} ${dateStr} (${candles.length} candles).`);
}

main()
  .catch(e => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());