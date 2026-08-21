import { PrismaClient } from '@prisma/client';
import type { PerformanceMetrics, EquityPoint, Trade } from '../../types';

const prisma = new PrismaClient();

export class PerformanceService {
  async computeReplayPerformance(replaySessionId: string): Promise<PerformanceMetrics> {
    const replay = await prisma.replaySession.findUniqueOrThrow({
      where: { id: replaySessionId },
      include: { trades: { orderBy: { exitTime: 'asc' } } },
    });

    const trades = replay.trades;
    const startingCapital = Number(replay.startCapital);
    const grossPnl = trades.reduce((a, t) => a + Number(t.pnl), 0);
    const charges = trades.reduce((a, t) => a + Number(t.charges), 0);
    const netPnl = trades.reduce((a, t) => a + Number(t.netPnl), 0);
    const endingCapital = startingCapital + netPnl;

    const wins = trades.filter(t => Number(t.netPnl) > 0);
    const losses = trades.filter(t => Number(t.netPnl) <= 0);

    // Equity curve per closed trade
    let equity = startingCapital;
    const equityCurve: EquityPoint[] = [{ timestamp: replay.replayDatetime, value: equity }];
    for (const t of trades) {
      equity += Number(t.netPnl);
      equityCurve.push({ timestamp: t.exitTime ?? replay.replayDatetime, value: equity });
    }

    // Max drawdown from equity curve
    let peak = startingCapital;
    let maxDrawdown = 0;
    const drawdownCurve: EquityPoint[] = [];
    for (const p of equityCurve) {
      peak = Math.max(peak, p.value);
      const dd = peak - p.value;
      maxDrawdown = Math.max(maxDrawdown, dd);
      drawdownCurve.push({ timestamp: p.timestamp, value: -dd });
    }

    const avgWin = wins.length ? wins.reduce((a, t) => a + Number(t.netPnl), 0) / wins.length : 0;
    const avgLoss = losses.length ? Math.abs(losses.reduce((a, t) => a + Number(t.netPnl), 0) / losses.length) : 0;
    const grossProfit = wins.reduce((a, t) => a + Number(t.netPnl), 0);
    const grossLoss = Math.abs(losses.reduce((a, t) => a + Number(t.netPnl), 0));

    const sortedByNet = [...trades].sort((a, b) => Number(b.netPnl) - Number(a.netPnl));

    return {
      startingCapital,
      endingCapital,
      grossPnl,
      charges,
      netPnl,
      returnPercent: startingCapital ? (netPnl / startingCapital) * 100 : 0,
      totalTrades: trades.length,
      winningTrades: wins.length,
      losingTrades: losses.length,
      winRate: trades.length ? (wins.length / trades.length) * 100 : 0,
      avgWin,
      avgLoss,
      riskRewardRatio: avgLoss > 0 ? avgWin / avgLoss : 0,
      profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0,
      maxDrawdown,
      largestWin: wins.length ? Number(sortedByNet[0].netPnl) : 0,
      largestLoss: losses.length ? Number(sortedByNet[sortedByNet.length - 1].netPnl) : 0,
      avgHoldingTime: trades.length
        ? trades.reduce((a, t) => a + (t.duration ?? 0), 0) / trades.length
        : 0,
      bestTrade: sortedByNet[0] ? (sortedByNet[0] as unknown as Trade) : null,
      worstTrade: sortedByNet[sortedByNet.length - 1] ? (sortedByNet[sortedByNet.length - 1] as unknown as Trade) : null,
      longPnl: trades.filter(t => t.side === 'BUY').reduce((a, t) => a + Number(t.netPnl), 0),
      shortPnl: trades.filter(t => t.side === 'SELL').reduce((a, t) => a + Number(t.netPnl), 0),
      equityCurve,
      drawdownCurve,
    };
  }
}
