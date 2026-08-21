import { ExecutionModel } from '../../types';
import type { MarketCandle, OrderSide } from '../../types';

export interface FillResult {
  filled: boolean;
  fillPrice: number | null;
  reason: string;
}

export interface SlTargetCheck {
  stopLossHit: boolean;
  targetHit: boolean;
  exitPrice: number | null;
  ambiguous: boolean;
}

/**
 * EXECUTION MODEL DOCUMENTATION
 * =============================
 * Historical 1-minute OHLCV data does NOT reveal the intrabar sequence of
 * trades. Therefore we use deterministic rules and NEVER claim tick accuracy:
 *
 * MARKET orders: fill at the current candle's close (the only known price at
 * decision time), adjusted by configured slippage. Deterministic.
 *
 * LIMIT orders:
 *   BUY LIMIT fills when candle.low <= limitPrice, at min(limitPrice, open).
 *   SELL LIMIT fills when candle.high >= limitPrice, at max(limitPrice, open).
 *   (If the candle gaps past the limit at open, you get the better open price.)
 *
 * STOP orders (SL-M):
 *   BUY STOP triggers when candle.high >= stopPrice -> fill at stopPrice.
 *   SELL STOP triggers when candle.low <= stopPrice -> fill at stopPrice.
 *
 * SL / TARGET AMBIGUITY RULE
 * ==========================
 * If a single candle touches BOTH SL and target, the intrabar order is unknown.
 * Default CONSERVATIVE = worst case for trader: SL assumed hit first.
 * Advanced options: OPTIMISTIC (target first), OPEN_FIRST (closer to open),
 * CLOSE_FIRST (decide by close direction). This is a documented limitation.
 */
export class ExecutionEngine {
  constructor(private model: ExecutionModel = ExecutionModel.CONSERVATIVE) {}

  marketFill(candleClose: number): FillResult {
    return { filled: true, fillPrice: candleClose, reason: 'MARKET_FILL_AT_CLOSE' };
  }

  limitFill(side: OrderSide, limitPrice: number, candle: MarketCandle): FillResult {
    if (side === 'BUY') {
      if (candle.low <= limitPrice) {
        const price = Math.min(limitPrice, candle.open);
        return { filled: true, fillPrice: price, reason: 'LIMIT_BUY_FILLED' };
      }
    } else {
      if (candle.high >= limitPrice) {
        const price = Math.max(limitPrice, candle.open);
        return { filled: true, fillPrice: price, reason: 'LIMIT_SELL_FILLED' };
      }
    }
    return { filled: false, fillPrice: null, reason: 'NOT_TOUCHED' };
  }

  stopFill(side: OrderSide, stopPrice: number, candle: MarketCandle): FillResult {
    if (side === 'BUY') {
      if (candle.high >= stopPrice) {
        return { filled: true, fillPrice: Math.max(stopPrice, candle.open), reason: 'STOP_BUY_TRIGGERED' };
      }
    } else {
      if (candle.low <= stopPrice) {
        return { filled: true, fillPrice: Math.min(stopPrice, candle.open), reason: 'STOP_SELL_TRIGGERED' };
      }
    }
    return { filled: false, fillPrice: null, reason: 'NOT_TRIGGERED' };
  }

  /**
   * Check whether SL or Target was touched within a candle for an open position.
   * Deterministic per configured ambiguity model.
   */
  checkSlTarget(
    positionSide: 'LONG' | 'SHORT',
    entryPrice: number,
    slPrice: number,
    targetPrice: number,
    candle: MarketCandle
  ): SlTargetCheck {
    if (positionSide === 'LONG') {
      const stopLossHit = candle.low <= slPrice;
      const targetHit = candle.high >= targetPrice;
      return this.resolve(positionSide, entryPrice, slPrice, targetPrice, candle, stopLossHit, targetHit);
    } else {
      const stopLossHit = candle.high >= slPrice;
      const targetHit = candle.low <= targetPrice;
      return this.resolve(positionSide, entryPrice, slPrice, targetPrice, candle, stopLossHit, targetHit);
    }
  }

  private resolve(
    positionSide: 'LONG' | 'SHORT',
    entryPrice: number,
    slPrice: number,
    targetPrice: number,
    candle: MarketCandle,
    stopLossHit: boolean,
    targetHit: boolean
  ): SlTargetCheck {
    if (!stopLossHit && !targetHit) {
      return { stopLossHit: false, targetHit: false, exitPrice: null, ambiguous: false };
    }

    let exitPrice: number;

    if (stopLossHit && targetHit) {
      // AMBIGUOUS CANDLE — apply configured deterministic rule
      switch (this.model) {
        case ExecutionModel.OPTIMISTIC:
          exitPrice = targetPrice;
          break;
        case ExecutionModel.OPEN_FIRST: {
          // whichever level is closer to the candle open is deemed hit first
          const dSl = Math.abs(candle.open - slPrice);
          const dTg = Math.abs(candle.open - targetPrice);
          exitPrice = dSl <= dTg ? slPrice : targetPrice;
          break;
        }
        case ExecutionModel.CLOSE_FIRST: {
          // if close is beyond target assume target won; else SL
          const closedBeyondTarget =
            positionSide === 'LONG'
              ? candle.close >= targetPrice
              : candle.close <= targetPrice;
          exitPrice = closedBeyondTarget ? targetPrice : slPrice;
          break;
        }
        case ExecutionModel.CONSERVATIVE:
        default:
          // WORST CASE FOR TRADER: SL first regardless of direction
          exitPrice = slPrice;
          break;
      }
      return { stopLossHit: true, targetHit: true, exitPrice, ambiguous: true };
    }

    if (stopLossHit) {
      return { stopLossHit: true, targetHit: false, exitPrice: slPrice, ambiguous: false };
    }
    return { stopLossHit: false, targetHit: true, exitPrice: targetPrice, ambiguous: false };
  }
}
