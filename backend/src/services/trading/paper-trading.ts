import { PrismaClient, Prisma } from '@prisma/client';
import { ExecutionModel } from '../../types';
import type { MarketCandle, OrderSide } from '../../types';
import { ExecutionEngine } from './execution';
import { ChargesEngine } from './charges';

const prisma = new PrismaClient();

export interface PlaceOrderParams {
  replaySessionId: string;
  userId: string;
  side: 'BUY' | 'SELL';
  type: 'MARKET' | 'LIMIT' | 'STOP' | 'STOP_LIMIT';
  quantity: number;
  price?: number;
  stopPrice?: number;
  slPrice?: number;
  targetPrice?: number;
}

/**
 * PAPER TRADING ENGINE
 * Deterministic order lifecycle driven by replay candles only.
 */
export class PaperTradingEngine {
  private exec: ExecutionEngine;
  private charges: ChargesEngine;

  constructor(ambiguityModel: ExecutionModel = ExecutionModel.CONSERVATIVE) {
    this.exec = new ExecutionEngine(ambiguityModel);
    this.charges = new ChargesEngine();
  }

  async placeOrder(params: PlaceOrderParams): Promise<{ orderId: string; filled: boolean; fillPrice?: number }> {
    const replay = await prisma.replaySession.findUnique({
      where: { id: params.replaySessionId },
      include: { session: true },
    });
    if (!replay || replay.userId !== params.userId) throw new Error('Replay not found');
    if (!replay.isActive || replay.isCompleted) throw new Error('Replay is closed');

    const settings = replay.settings as { zeroCharges?: boolean; slippagePct?: number };

    // Get current candle (<= replayDatetime enforced)
    const candleRow = await prisma.marketCandle.findFirst({
      where: {
        sessionId: replay.sessionId,
        timeframe: '1m',
        timestamp: { lte: replay.replayDatetime },
      },
      orderBy: { timestamp: 'desc' },
    });
    if (!candleRow) throw new Error('No candle available at current replay time');

    const currentPrice = Number(candleRow.close);

    // MARKET fills immediately at close (+slippage applied at position valuation level if configured)
    if (params.type === 'MARKET') {
      return this.executeMarketFill(params, currentPrice, settings);
    }

    // Pending orders stored; evaluated on each advance
    const order = await prisma.order.create({
      data: {
        replaySessionId: params.replaySessionId,
        instrumentId: replay.session.instrumentId,
        side: params.side,
        type: params.type,
        quantity: params.quantity,
        price: params.price !== undefined ? new Prisma.Decimal(params.price) : null,
        stopPrice: params.stopPrice !== undefined ? new Prisma.Decimal(params.stopPrice) : null,
        status: 'PENDING',
        slPrice: params.slPrice !== undefined ? new Prisma.Decimal(params.slPrice) : null,
        targetPrice: params.targetPrice !== undefined ? new Prisma.Decimal(params.targetPrice) : null,
      },
    });
    return { orderId: order.id, filled: false };
  }

  private async executeMarketFill(
    params: PlaceOrderParams,
    fillPrice: number,
    settings: { zeroCharges?: boolean }
  ) {
    const result = await this.processFill(params, fillPrice, settings);
    return result;
  }

  /**
   * Core deterministic fill processing:
   * - Opens/reverses/closes positions
   * - Applies SL/Target when the NEXT candle(s) arrive (on advance)
   */
  private async processFill(
    params: PlaceOrderParams,
    fillPrice: number,
    settings: { zeroCharges?: boolean },
    existingPositionId?: string
  ): Promise<{ orderId: string; filled: boolean; fillPrice?: number }> {
    const replay = await prisma.replaySession.findUniqueOrThrow({
      where: { id: params.replaySessionId },
      include: { session: true },
    });

    const buyValue = fillPrice * params.quantity;
    const sellValue = fillPrice * params.quantity;

    const openPosition = await prisma.position.findFirst({
      where: { replaySessionId: params.replaySessionId, isClosed: false },
    });

    let position = openPosition;
    let closingTrade = false;

    if (!position) {
      position = await prisma.position.create({
        data: {
          replaySessionId: params.replaySessionId,
          instrumentId: replay.session.instrumentId,
          side: params.side === 'BUY' ? 'LONG' : 'SHORT',
          quantity: params.quantity,
          avgEntryPrice: new Prisma.Decimal(fillPrice),
          currentPrice: new Prisma.Decimal(fillPrice),
          marginUsed: new Prisma.Decimal(buyValue / 5), // intraday leverage ~5x assumption
          slPrice: params.slPrice !== undefined ? new Prisma.Decimal(params.slPrice) : null,
          targetPrice: params.targetPrice !== undefined ? new Prisma.Decimal(params.targetPrice) : null,
          openedAt: replay.replayDatetime,
        },
      });
    } else {
      const posSide = position.side as 'LONG' | 'SHORT';
      const orderSideReduces =
        (posSide === 'LONG' && params.side === 'SELL') ||
        (posSide === 'SHORT' && params.side === 'BUY');
      if (orderSideReduces) {
        closingTrade = true;
      } else if (
        (posSide === 'LONG' && params.side === 'BUY') ||
        (posSide === 'SHORT' && params.side === 'SELL')
      ) {
        // increase position size (average up/down)
        const oldQty = position.quantity;
        const newQty = oldQty + params.quantity;
        const avg =
          (Number(position.avgEntryPrice) * oldQty + fillPrice * params.quantity) / newQty;
        position = await prisma.position.update({
          where: { id: position.id },
          data: {
            quantity: newQty,
            avgEntryPrice: new Prisma.Decimal(avg),
            slPrice: params.slPrice !== undefined ? new Prisma.Decimal(params.slPrice) : position.slPrice,
            targetPrice: params.targetPrice !== undefined ? new Prisma.Decimal(params.targetPrice) : position.targetPrice,
          },
        });
        return { orderId: '', filled: true, fillPrice };
      }
    }

    if (closingTrade && position && openPosition) {
      // Close position -> create Trade with P&L and charges
      const posSide = position.side as 'LONG' | 'SHORT';
      const entryPrice = Number(position.avgEntryPrice);
      const qty = Math.min(params.quantity, position.quantity);

      const grossPnl =
        posSide === 'LONG'
          ? (fillPrice - entryPrice) * qty
          : (entryPrice - fillPrice) * qty;

      const chargeBreakdown = await this.charges.calculate({
        segment: 'INTRADAY_EQ',
        buyValue: posSide === 'LONG' ? entryPrice * qty : fillPrice * qty,
        sellValue: posSide === 'LONG' ? fillPrice * qty : entryPrice * qty,
        quantity: qty,
        zeroCharges: settings?.zeroCharges ?? false,
      });

      const netPnl = grossPnl - chargeBreakdown.total;

      await prisma.trade.create({
        data: {
          userId: params.userId,
          replaySessionId: params.replaySessionId,
          positionId: position.id,
          instrumentId: position.instrumentId,
          side: posSide === 'LONG' ? 'BUY' : 'SELL',
          quantity: qty,
          entryPrice: new Prisma.Decimal(entryPrice),
          exitPrice: new Prisma.Decimal(fillPrice),
          pnl: new Prisma.Decimal(Math.round(grossPnl * 100) / 100),
          charges: new Prisma.Decimal(chargeBreakdown.total),
          netPnl: new Prisma.Decimal(Math.round(netPnl * 100) / 100),
          entryTime: position.openedAt,
          exitTime: replay.replayDatetime,
          duration: Math.floor(
            (replay.replayDatetime.getTime() - position.openedAt.getTime()) / 1000
          ),
        },
      });

      const remaining = position.quantity - qty;
      if (remaining <= 0) {
        await prisma.position.update({
          where: { id: position.id },
          data: { isClosed: true, closedAt: replay.replayDatetime, realizedPnl: new Prisma.Decimal(grossPnl) },
        });
      } else {
        await prisma.position.update({
          where: { id: position.id },
          data: {
            quantity: remaining,
            realizedPnl: new Prisma.Decimal(Number(position.realizedPnl) + grossPnl),
          },
        });
      }

      // update capital
      const newCapital = Number(replay.currentCapital) + netPnl;
      await prisma.replaySession.update({
        where: { id: replay.id },
        data: { currentCapital: new Prisma.Decimal(newCapital) },
      });
    }

    return { orderId: '', filled: true, fillPrice };
  }

  /** Called by ReplayEngine.advance for each newly revealed candle. */
  async processPendingOrdersAndSlTargets(replaySessionId: string, candle: MarketCandle): Promise<void> {
    const replay = await prisma.replaySession.findUniqueOrThrow({ where: { id: replaySessionId } });
    const settings = replay.settings as { ambiguityModel?: ExecutionModel; zeroCharges?: boolean };
    const engine = new PaperTradingEngine(settings?.ambiguityModel ?? ExecutionModel.CONSERVATIVE);

    // 1. pending LIMIT/STOP orders
    const pending = await prisma.order.findMany({
      where: { replaySessionId, status: 'PENDING' },
    });
    for (const order of pending) {
      const side = order.side as OrderSide;
      let fill: { filled: boolean; fillPrice: number | null } = { filled: false, fillPrice: null };

      if (order.type === 'LIMIT' && order.price) {
        fill = engine.exec.limitFill(side, Number(order.price), candle);
      } else if ((order.type === 'STOP' || order.type === 'STOP_LIMIT') && order.stopPrice) {
        fill = engine.exec.stopFill(side, Number(order.stopPrice), candle);
      }

      if (fill.filled && fill.fillPrice !== null) {
        await prisma.order.update({
          where: { id: order.id },
          data: {
            status: 'FILLED',
            avgFillPrice: new Prisma.Decimal(fill.fillPrice),
            filledQuantity: order.quantity,
            filledAt: candle.timestamp,
          },
        });
        await engine.processFill(
          {
            replaySessionId,
            userId: replay.userId,
            side,
            type: order.type as 'MARKET',
            quantity: order.quantity,
            slPrice: order.slPrice ? Number(order.slPrice) : undefined,
            targetPrice: order.targetPrice ? Number(order.targetPrice) : undefined,
          },
          fill.fillPrice,
          settings ?? {},
          undefined
        );
      }
    }

    // 2. open position SL/Target checks against this candle
    const position = await prisma.position.findFirst({
      where: { replaySessionId, isClosed: false },
    });
    if (position && position.slPrice && position.targetPrice) {
      const check = engine.exec.checkSlTarget(
        position.side as 'LONG' | 'SHORT',
        Number(position.avgEntryPrice),
        Number(position.slPrice),
        Number(position.targetPrice),
        candle
      );
      if (check.exitPrice !== null) {
        const exitSide = position.side === 'LONG' ? 'SELL' : 'BUY';
        await engine.processFill(
          {
            replaySessionId,
            userId: replay.userId,
            side: exitSide as 'SELL',
            type: 'MARKET',
            quantity: position.quantity,
          },
          check.exitPrice,
          settings ?? {},
          position.id
        );
        await prisma.position.update({
          where: { id: position.id },
          data: { currentPrice: new Prisma.Decimal(check.exitPrice) },
        });
      }
    }

    // 3. mark-to-market unrealized P&L
    const openPos = await prisma.position.findFirst({
      where: { replaySessionId, isClosed: false },
    });
    if (openPos) {
      const dir = openPos.side === 'LONG' ? 1 : -1;
      const uPnl =
        (candle.close - Number(openPos.avgEntryPrice)) * openPos.quantity * dir;
      await prisma.position.update({
        where: { id: openPos.id },
        data: {
          currentPrice: new Prisma.Decimal(candle.close),
          unrealizedPnl: new Prisma.Decimal(Math.round(uPnl * 100) / 100),
        },
      });
    }
  }

  async squareOffAll(replaySessionId: string): Promise<void> {
    const replay = await prisma.replaySession.findUniqueOrThrow({ where: { id: replaySessionId } });
    const position = await prisma.position.findFirst({
      where: { replaySessionId, isClosed: false },
    });
    if (!position) return;

    const lastCandle = await prisma.marketCandle.findFirst({
      where: { sessionId: replay.sessionId, timeframe: '1m', timestamp: { lte: replay.replayDatetime } },
      orderBy: { timestamp: 'desc' },
    });
    if (!lastCandle) return;

    const settings = replay.settings as Record<string, unknown>;
    await this.processFill(
      {
        replaySessionId,
        userId: replay.userId,
        side: position.side === 'LONG' ? 'SELL' : 'BUY',
        type: 'MARKET',
        quantity: position.quantity,
      },
      Number(lastCandle.close),
      settings as { zeroCharges?: boolean },
      position.id
    );
  }
}
