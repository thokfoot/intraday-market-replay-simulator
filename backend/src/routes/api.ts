import { Router, Response } from 'express';
import { PrismaClient, Prisma } from '@prisma/client';
import { authService, requireAuth, AuthedRequest } from '../middleware/auth';
import { ReplayEngine } from '../services/replay/engine';
import { IndicatorEngine } from '../services/indicators/engine';
import { PaperTradingEngine } from '../services/trading/paper-trading';
import { PerformanceService } from '../services/analytics/performance';
import { ExecutionModel } from '../types';
import { scanMarketAtTime } from '../services/scanner/engine';
import rateLimit from 'express-rate-limit';

const router = Router();
const prisma = new PrismaClient();
const replayEngine = new ReplayEngine();
const indicatorEngine = new IndicatorEngine();
const performanceService = new PerformanceService();

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

router.use(apiLimiter);

// ---------- HEALTH ----------
router.get('/health', async (_req, res) => {
  const checks: Record<string, string> = {};
  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.database = 'ok';
  } catch {
    checks.database = 'error';
  }
  res.json({
    application: 'market-replay-backend',
    version: '1.0.0',
    environment: process.env.NODE_ENV || 'development',
    database: checks.database,
    worker: 'not-configured-mvp',
    dataProvider: process.env.DHAN_ACCESS_TOKEN ? 'dhan-configured' : 'file-provider',
    time: new Date().toISOString(),
  });
});

// ---------- AUTH ----------
router.get('/auth/me', requireAuth, async (req: AuthedRequest, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.authUser!.userId },
    select: { id: true, email: true, name: true, role: true, capital: true },
  });
  res.json(user);
});

router.post('/auth/register', async (req, res) => {
  try {
    const { email, password, name } = req.body as { email?: string; password?: string; name?: string };
    if (!email || !password || password.length < 8) {
      res.status(400).json({ error: 'Email and password (min 8 chars) required' });
      return;
    }
    const user = await authService.register(email, password, name);
    res.status(201).json(user);
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

router.post('/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body as { email?: string; password?: string };
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password required' });
      return;
    }
    const result = await authService.login(email, password);
    res.json(result);
  } catch (e) {
    res.status(401).json({ error: (e as Error).message });
  }
});

// ---------- MARKETS ----------
router.get('/markets', requireAuth, async (_req, res) => {
  const usProviderConfigured = !!(process.env.US_DATA_PROVIDER && process.env.US_DATA_PROVIDER !== 'none');
  res.json([
    {
      market: 'INDIA',
      label: 'India',
      flag: '🇮🇳',
      exchanges: ['NSE'],
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      providerConfigured: true, // file/synthetic dev pipeline available
      note: null,
    },
    {
      market: 'USA',
      label: 'United States',
      flag: '🇺🇸',
      exchanges: ['NYSE', 'NASDAQ', 'NYSE Arca'],
      currency: 'USD',
      timezone: 'America/New_York',
      providerConfigured: usProviderConfigured,
      note: usProviderConfigured ? null : 'US historical data provider not configured',
    },
  ]);
});

// ---------- INSTRUMENT SEARCH ----------
router.get('/instruments/search', requireAuth, async (req, res) => {
  const q = ((req.query.q as string) || '').trim();
  const market = req.query.market as string | undefined;
  const type = req.query.type as string | undefined;
  const take = Math.min(parseInt((req.query.limit as string) || '20', 10), 50);

  if (!q) {
    res.json([]);
    return;
  }

  const instruments = await prisma.instrument.findMany({
    where: {
      isActive: true,
      ...(market ? { market: market as never } : {}),
      ...(type && type !== 'ALL' ? { instrumentType: type as never } : {}),
      OR: [
        { symbol: { contains: q, mode: 'insensitive' } },
        { name: { contains: q, mode: 'insensitive' } },
      ],
    },
    select: {
      id: true, symbol: true, name: true, market: true, exchange: true,
      instrumentType: true, currency: true,
    },
    orderBy: [{ symbol: 'asc' }],
    take,
  });

  // Attach verified-data availability per instrument
  const ids = instruments.map(i => i.id);
  const counts = await prisma.tradingSession.groupBy({
    by: ['instrumentId'],
    where: { instrumentId: { in: ids }, status: 'COMPLETE' },
    _count: { id: true },
  });
  const countMap = new Map(counts.map(c => [c.instrumentId, c._count.id]));

  res.json(
    instruments.map(i => ({
      ...i,
      verifiedDays: countMap.get(i.id) ?? 0,
    }))
  );
});

// ---------- INSTRUMENTS ----------
router.get('/instruments', requireAuth, async (req, res) => {
  const market = req.query.market as string | undefined;
  const type = req.query.type as string | undefined;
  const instruments = await prisma.instrument.findMany({
    where: {
      isActive: true,
      ...(market ? { market: market as never } : {}),
      ...(type && type !== 'ALL' ? { instrumentType: type as never } : {}),
    },
    select: { id: true, symbol: true, name: true, market: true, exchange: true, segment: true, instrumentType: true, currency: true, lotSize: true, tickSize: true },
    orderBy: { symbol: 'asc' },
  });
  res.json(instruments);
});

// ---------- TRADING DAYS ----------
router.get('/trading-days', requireAuth, async (req, res) => {
  const instrumentId = req.query.instrumentId as string | undefined;
  const sessions = await prisma.tradingSession.findMany({
    where: {
      ...(instrumentId ? { instrumentId } : {}),
      status: 'COMPLETE',
    },
    select: {
      date: true,
      status: true,
      qualityScore: true,
      actualCandles: true,
      expectedCandles: true,
      instrument: { select: { symbol: true } },
    },
    orderBy: { date: 'desc' },
    take: 250,
  });
  // Only COMPLETE sessions are exposed to normal users (replayable list)
  res.json(
    sessions.map(s => ({
      date: s.date,
      instrument: s.instrument.symbol,
      status: s.status,
      qualityScore: Number(s.qualityScore),
      candles: s.actualCandles,
      replayable: s.status === 'COMPLETE' && Number(s.qualityScore) === 100,
    }))
  );
});

router.get('/trading-days/:date/status', requireAuth, async (req, res) => {
  const session = await prisma.tradingSession.findFirst({
    where: { date: new Date(req.params.date) },
    include: { qualityReportRel: true },
  });
  if (!session) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  res.json({
    date: session.date,
    status: session.status,
    qualityScore: Number(session.qualityScore),
    report: session.qualityReportRel?.checks ?? null,
  });
});

// ---------- REPLAY ----------
/** Convenience endpoint: create replay by instrument+date (only COMPLETE sessions). */
router.post('/replay/create-by-date', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const { instrumentId, date, startCapital, speed } = req.body as {
      instrumentId?: string;
      date?: string;
      startCapital?: number;
      speed?: number;
    };
    if (!instrumentId || !date || !startCapital) {
      res.status(400).json({ error: 'instrumentId, date, startCapital required' });
      return;
    }
    const session = await prisma.tradingSession.findFirst({
      where: { instrumentId, date: new Date(date), status: 'COMPLETE' },
    });
    if (!session) {
      res.status(404).json({ error: 'No verified complete session for that instrument/date' });
      return;
    }
    const firstCandle = await prisma.marketCandle.findFirst({
      where: { sessionId: session.id, timeframe: '1m' },
      orderBy: { timestamp: 'asc' },
    });
    if (!firstCandle) {
      res.status(500).json({ error: 'Session has no candle data' });
      return;
    }
    const replay = await prisma.replaySession.create({
      data: {
        userId: req.authUser!.userId,
        sessionId: session.id,
        startCapital,
        currentCapital: startCapital,
        replayDatetime: firstCandle.timestamp,
        speed: speed ?? 1,
        settings: {
          slippagePct: 0,
          ambiguityModel: ExecutionModel.CONSERVATIVE,
          zeroCharges: false,
          riskLimits: { maxDailyLossPct: 10, maxTrades: 50, maxPositionSize: 1000 },
        },
      },
    });
    res.status(201).json({ replayId: replay.id, replayDatetime: replay.replayDatetime });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

router.post('/replay/create', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const { sessionId, startCapital, speed, startTime } = req.body as {
      sessionId?: string;
      startCapital?: number;
      speed?: number;
      startTime?: string;
    };
    if (!sessionId || !startCapital || startCapital <= 0) {
      res.status(400).json({ error: 'sessionId and positive startCapital required' });
      return;
    }

    const session = await prisma.tradingSession.findUnique({
      where: { id: sessionId },
      include: { instrument: true },
    });
    if (!session) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    if (session.status !== 'COMPLETE') {
      res.status(400).json({ error: `Session not replayable (status=${session.status})` });
      return;
    }

    // Replay must start at or after first candle
    const firstCandle = await prisma.marketCandle.findFirst({
      where: { sessionId, timeframe: '1m' },
      orderBy: { timestamp: 'asc' },
    });
    if (!firstCandle) {
      res.status(500).json({ error: 'No candle data for verified session' });
      return;
    }

    const requestedStart = startTime ? new Date(startTime) : new Date(firstCandle.timestamp);
    if (requestedStart < new Date(firstCandle.timestamp)) {
      res.status(400).json({ error: 'Start time before verified session start' });
      return;
    }

    const replay = await prisma.replaySession.create({
      data: {
        userId: req.authUser!.userId,
        sessionId,
        startCapital,
        currentCapital: startCapital,
        replayDatetime: requestedStart,
        speed: speed ?? 1,
        settings: {
          slippagePct: 0,
          ambiguityModel: ExecutionModel.CONSERVATIVE,
          zeroCharges: false,
          riskLimits: {
            maxDailyLossPct: 10,
            maxTrades: 50,
            maxPositionSize: 1000,
          },
        },
      },
    });

    res.status(201).json({ replayId: replay.id, replayDatetime: replay.replayDatetime });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

/** Helper: load replay enforcing ownership + cutoff */
async function loadReplayForUser(replayId: string, userId: string) {
  const replay = await prisma.replaySession.findUnique({
    where: { id: replayId },
    include: {
      session: { include: { instrument: true, qualityReportRel: true } },
    },
  });
  if (!replay) throw new Error('Replay not found');
  if (replay.userId !== userId) throw new Error('Forbidden');
  return replay;
}

router.get('/replay/:id/state', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const replay = await loadReplayForUser(req.params.id, req.authUser!.userId);
    const lastCandleRow = await prisma.marketCandle.findFirst({
      where: { sessionId: replay.sessionId, timeframe: '1m', timestamp: { lte: replay.replayDatetime } },
      orderBy: { timestamp: 'desc' },
    });
    const position = await prisma.position.findFirst({
      where: { replaySessionId: replay.id, isClosed: false },
    });
    res.json({
      replayId: replay.id,
      replayDatetime: replay.replayDatetime,
      isCompleted: replay.isCompleted,
      isActive: replay.isActive,
      capital: Number(replay.currentCapital),
      startCapital: Number(replay.startCapital),
      unrealizedPnl: position ? Number(position.unrealizedPnl) : 0,
      ltp: lastCandleRow ? Number(lastCandleRow.close) : null,
      instrument: replay.session.instrument.symbol,
      date: replay.session.date,
    });
  } catch (e) {
    res.status(403).json({ error: (e as Error).message });
  }
});

/**
 * CRITICAL ENDPOINT — candles with enforced cutoff.
 * Test asserts no timestamp > replayDatetime is ever returned here.
 */
router.get('/replay/:id/candles', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const replay = await loadReplayForUser(req.params.id, req.authUser!.userId);
    const timeframe = (req.query.timeframe as string) || '1m';
    const window = parseInt((req.query.window as string) || '375', 10);

    // Server-side cutoff enforcement:
    const baseCandles = await replayEngine.getRecentCandles(
      replay.sessionId,
      replay.replayDatetime, // HARD CUTOFF
      Math.min(window * 60, 2000) // fetch enough base candles to aggregate
    );

    const targetMinutes = timeframe === '1m' ? 1 : parseInt(timeframe.replace('m', ''), 10);
    const derived =
      targetMinutes === 1 ? baseCandles.slice(-Math.min(window, baseCandles.length)) : replayEngine.aggregateCandles(baseCandles, targetMinutes).slice(-window);

    // Defensive assertion: never emit future candles even on aggregation bug
    const cutoffMs = new Date(replay.replayDatetime).getTime();
    const safe = derived.filter(c => c.timestamp.getTime() <= cutoffMs);

    res.json(
      safe.map(c => ({
        timestamp: c.timestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: Number(c.volume),
        oi: c.oi !== undefined ? Number(c.oi) : null,
        timeframe: c.timeframe,
      }))
    );
  } catch (e) {
    res.status(403).json({ error: (e as Error).message });
  }
});

// ---------- SCANNER (market-wide, cutoff-enforced) ----------
router.get('/replay/:id/scanner', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const replay = await loadReplayForUser(req.params.id, req.authUser!.userId);
    // Authoritative cutoff comes from server-side replay state — never from the client
    const result = await scanMarketAtTime(
      replay.session.instrument.market as 'INDIA' | 'USA',
      replay.session.date,
      replay.replayDatetime
    );
    res.json(result);
  } catch (e) {
    res.status(403).json({ error: (e as Error).message });
  }
});

router.get('/replay/:id/indicators', requireAuth, async (req: AuthedRequest, res) => {  try {
    const replay = await loadReplayForUser(req.params.id, req.authUser!.userId);
    const names = ((req.query.names as string) || 'VWAP,EMA9,EMA20,RSI14').split(',');
    const baseCandles = await replayEngine.getCandlesUpTo(replay.sessionId, replay.replayDatetime);

    const out: Record<string, unknown> = {};
    for (const name of names.map(n => n.trim())) {
      switch (name) {
        case 'VWAP':
          out.VWAP = indicatorEngine.vwap(baseCandles);
          break;
        case 'EMA9':
          out.EMA9 = indicatorEngine.ema(baseCandles, 9);
          break;
        case 'EMA20':
          out.EMA20 = indicatorEngine.ema(baseCandles, 20);
          break;
        case 'EMA21':
          out.EMA21 = indicatorEngine.ema(baseCandles, 21);
          break;
        case 'RSI14':
          out.RSI14 = indicatorEngine.rsi(baseCandles, 14);
          break;
        case 'ORB15':
          out.ORB15 = indicatorEngine.openingRange(baseCandles, 15);
          break;
      }
    }
    res.json(out);
  } catch (e) {
    res.status(403).json({ error: (e as Error).message });
  }
});

router.post('/replay/:id/advance', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const replay = await loadReplayForUser(req.params.id, req.authUser!.userId);
    if (!replay.isActive || replay.isCompleted) {
      res.status(400).json({ error: 'Replay finished' });
      return;
    }

    const steps = Math.min(parseInt(((req.body as { steps?: number }).steps ?? 1).toString(), 10), 375);
    const engine = new PaperTradingEngine();

    let advanced = 0;
    for (let i = 0; i < steps; i++) {
      const nextTime = await replayEngine.getNextCandleTime(replay.sessionId, replay.replayDatetime);
      if (!nextTime) break;

      const nextCandleRow = await prisma.marketCandle.findFirst({
        where: { sessionId: replay.sessionId, timeframe: '1m', timestamp: nextTime },
      });
      if (!nextCandleRow) break;

      await prisma.replaySession.update({
        where: { id: replay.id },
        data: { replayDatetime: nextTime },
      });
      Object.assign(replay, { replayDatetime: nextTime });

      await engine.processPendingOrdersAndSlTargets(replay.id, {
        timestamp: nextCandleRow.timestamp,
        open: Number(nextCandleRow.open),
        high: Number(nextCandleRow.high),
        low: Number(nextCandleRow.low),
        close: Number(nextCandleRow.close),
        volume: nextCandleRow.volume,
        timeframe: '1m',
      });

      advanced++;
    }

    const endOfData = (await replayEngine.getNextCandleTime(replay.sessionId, replay.replayDatetime)) === null;
    if (endOfData && !replay.isCompleted) {
      // Square-off open intraday positions at final price, then complete day
      await engine.squareOffAll(replay.id);
      await prisma.replaySession.update({
        where: { id: replay.id },
        data: { isCompleted: true, isActive: false },
      });
    }

    res.json({ advancedTo: replay.replayDatetime, advanced, dayCompleted: endOfData });
  } catch (e) {
    res.status(403).json({ error: (e as Error).message });
  }
});

router.post('/replay/:id/reset', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const replay = await loadReplayForUser(req.params.id, req.authUser!.userId);
    const txs: Prisma.PrismaPromise<unknown>[] = [
      prisma.order.deleteMany({ where: { replaySessionId: replay.id } }),
      prisma.trade.deleteMany({ where: { replaySessionId: replay.id } }),
      prisma.position.deleteMany({ where: { replaySessionId: replay.id } }),
      prisma.portfolioSnapshot.deleteMany({ where: { replaySessionId: replay.id } }),
    ];
    await prisma.$transaction(txs);

    const firstCandle = await prisma.marketCandle.findFirst({
      where: { sessionId: replay.sessionId, timeframe: '1m' },
      orderBy: { timestamp: 'asc' },
    });
    const updated = await prisma.replaySession.update({
      where: { id: replay.id },
      data: {
        replayDatetime: firstCandle ? firstCandle.timestamp : replay.replayDatetime,
        currentCapital: replay.startCapital,
        isActive: true,
        isCompleted: false,
      },
    });
    res.json({ replayId: updated.id, replayDatetime: updated.replayDatetime, capital: Number(updated.currentCapital) });
  } catch (e) {
    res.status(403).json({ error: (e as Error).message });
  }
});

router.post('/replay/:id/jump', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const replay = await loadReplayForUser(req.params.id, req.authUser!.userId);
    const target = new Date((req.body as { targetTime?: string }).targetTime ?? '');
    if (isNaN(target.getTime())) {
      res.status(400).json({ error: 'Invalid targetTime' });
      return;
    }

    // JUMP never reveals future data: clamp target to [sessionStart, now]
    const firstCandle = await prisma.marketCandle.findFirst({
      where: { sessionId: replay.sessionId, timeframe: '1m' },
      orderBy: { timestamp: 'asc' },
    });
    if (!firstCandle) {
      res.status(500).json({ error: 'No data' });
      return;
    }
    const clampedForward = target > replay.replayDatetime ? replay.replayDatetime : target; // forward jumps are NOT allowed through jump (use advance)
    const clamped = clampedForward < firstCandle.timestamp ? firstCandle.timestamp : clampedForward;

    await prisma.replaySession.update({
      where: { id: replay.id },
      data: { replayDatetime: clamped },
    });
    res.json({ replayDatetime: clamped });
  } catch (e) {
    res.status(403).json({ error: (e as Error).message });
  }
});

// ---------- ORDERS ----------
router.post('/replay/:id/orders', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const replay = await loadReplayForUser(req.params.id, req.authUser!.userId);
    const b = req.body as {
      side?: 'BUY' | 'SELL';
      type?: 'MARKET' | 'LIMIT' | 'STOP' | 'STOP_LIMIT';
      quantity?: number;
      price?: number;
      stopPrice?: number;
      slPrice?: number;
      targetPrice?: number;
    };
    if (!b.side || !b.type || !b.quantity || b.quantity <= 0) {
      res.status(400).json({ error: 'side, type, quantity required' });
      return;
    }

    const engine = new PaperTradingEngine();
    const result = await engine.placeOrder({
      replaySessionId: replay.id,
      userId: req.authUser!.userId,
      side: b.side,
      type: b.type,
      quantity: b.quantity,
      price: b.price,
      stopPrice: b.stopPrice,
      slPrice: b.slPrice,
      targetPrice: b.targetPrice,
    });
    res.status(201).json(result);
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

router.post('/replay/:id/orders/:orderId/cancel', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const replay = await loadReplayForUser(req.params.id, req.authUser!.userId);
    const order = await prisma.order.findUnique({ where: { id: req.params.orderId } });
    if (!order || order.replaySessionId !== replay.id) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    if (order.status !== 'PENDING') {
      res.status(400).json({ error: `Cannot cancel order in status ${order.status}` });
      return;
    }
    await prisma.order.update({
      where: { id: order.id },
      data: { status: 'CANCELLED', cancelledAt: new Date() },
    });
    res.json({ cancelled: true });
  } catch (e) {
    res.status(403).json({ error: (e as Error).message });
  }
});

router.get('/replay/:id/positions', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const replay = await loadReplayForUser(req.params.id, req.authUser!.userId);
    const positions = await prisma.position.findMany({
      where: { replaySessionId: replay.id },
      orderBy: { openedAt: 'desc' },
    });
    res.json(positions.map(p => ({
      ...p,
      avgEntryPrice: Number(p.avgEntryPrice),
      currentPrice: Number(p.currentPrice),
      unrealizedPnl: Number(p.unrealizedPnl),
      realizedPnl: Number(p.realizedPnl),
      marginUsed: Number(p.marginUsed),
    })));
  } catch (e) {
    res.status(403).json({ error: (e as Error).message });
  }
});

router.get('/replay/:id/orders', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const replay = await loadReplayForUser(req.params.id, req.authUser!.userId);
    const orders = await prisma.order.findMany({
      where: { replaySessionId: replay.id },
      orderBy: { placedAt: 'desc' },
    });
    res.json(orders);
  } catch (e) {
    res.status(403).json({ error: (e as Error).message });
  }
});

router.get('/replay/:id/trades', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const replay = await loadReplayForUser(req.params.id, req.authUser!.userId);
    const trades = await prisma.trade.findMany({
      where: { replaySessionId: replay.id },
      orderBy: { exitTime: 'asc' },
    });
    res.json(trades.map(t => ({
      ...t,
      entryPrice: Number(t.entryPrice),
      exitPrice: t.exitPrice ? Number(t.exitPrice) : null,
      pnl: Number(t.pnl),
      charges: Number(t.charges),
      netPnl: Number(t.netPnl),
    })));
  } catch (e) {
    res.status(403).json({ error: (e as Error).message });
  }
});

// ---------- PERFORMANCE ----------
router.get('/replay/:id/performance', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const replay = await loadReplayForUser(req.params.id, req.authUser!.userId);
    const perf = await performanceService.computeReplayPerformance(replay.id);
    // Strip heavy trade objects from best/worst for payload
    const { bestTrade, worstTrade, ...rest } = perf;
    res.json({
      ...rest,
      bestTradeNetPnl: bestTrade ? Number(bestTrade.netPnl) : null,
      worstTradeNetPnl: worstTrade ? Number(worstTrade.netPnl) : null,
    });
  } catch (e) {
    res.status(403).json({ error: (e as Error).message });
  }
});

// ---------- JOURNAL ----------
const ALLOWED_TAGS = [
  'FOMO', 'REVENGE', 'EARLY_ENTRY', 'LATE_ENTRY', 'OVERTRADING', 'GOOD_SETUP',
  'BAD_SETUP', 'STOP_TOO_TIGHT', 'STOP_TOO_WIDE', 'TARGET_TOO_CLOSE',
  'IGNORED_VWAP', 'IGNORED_VOLUME', 'RULE_BREAK',
];

router.post('/replay/:id/journal', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const replay = await loadReplayForUser(req.params.id, req.authUser!.userId);
    const b = req.body as {
      action?: 'BUY' | 'SELL' | 'WAIT';
      reason?: string;
      setup?: string;
      confidence?: number;
      emotion?: string;
      mistake?: string;
      notes?: string;
      tags?: string[];
    };
    const tags = (b.tags ?? []).filter(t => ALLOWED_TAGS.includes(t));
    const entry = await prisma.tradeJournal.create({
      data: {
        userId: req.authUser!.userId,
        replaySessionId: replay.id,
        action: b.action ?? 'WAIT',
        reason: b.reason,
        setup: b.setup,
        confidence: b.confidence,
        emotion: b.emotion,
        mistake: b.mistake,
        notes: b.notes,
        tags,
      },
    });
    res.status(201).json(entry);
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

router.get('/replay/:id/journal', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const replay = await loadReplayForUser(req.params.id, req.authUser!.userId);
    const entries = await prisma.tradeJournal.findMany({
      where: { replaySessionId: replay.id },
      orderBy: { createdAt: 'asc' },
    });
    res.json(entries);
  } catch (e) {
    res.status(403).json({ error: (e as Error).message });
  }
});

export default router;