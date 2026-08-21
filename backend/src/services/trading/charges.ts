import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

export interface ChargeInput {
  segment: 'INTRADAY_EQ' | 'DELIVERY' | 'FUTURES' | 'OPTIONS';
  buyValue: number;
  sellValue: number;
  quantity: number;
  brokerProfileId?: string;
  zeroCharges?: boolean;
}

export interface ChargeBreakdown {
  brokerage: number;
  stt: number;
  exchangeCharges: number;
  sebiCharges: number;
  stampDuty: number;
  gst: number;
  total: number;
}

/**
 * CONFIGURABLE CHARGES ENGINE
 * Charges are NOT hard-coded permanently; defaults reflect a typical discount
 * broker intraday equity profile and can be overridden via BrokerProfile rows.
 * "Zero charges" mode supported for pure strategy learning.
 */
export class ChargesEngine {
  private defaultProfile = {
    brokerageFlatPerOrder: 20, // ₹20 or 0.03% whichever lower per executed order
    brokeragePct: 0.0003,
    sttSellPct: 0.00025, // STT on sell side, intraday equity
    exchangeTxnPct: 0.0000297, // NSE equity
    sebiFlatPerCr: 10, // ₹10 per crore of turnover
    stampBuyPct: 0.00003, // stamp duty on buy side
    gstPct: 0.18, // GST on (brokerage + txn + sebi)
  };

  async calculate(input: ChargeInput): Promise<ChargeBreakdown> {
    if (input.zeroCharges) {
      return {
        brokerage: 0,
        stt: 0,
        exchangeCharges: 0,
        sebiCharges: 0,
        stampDuty: 0,
        gst: 0,
        total: 0,
      };
    }

    let p = this.defaultProfile;
    if (input.brokerProfileId) {
      const profile = await prisma.brokerProfile.findUnique({
        where: { id: input.brokerProfileId },
      });
      if (profile) {
        const cfg = profile.brokerage as Record<string, number>;
        p = {
          brokerageFlatPerOrder: cfg.brokerageFlatPerOrder ?? p.brokerageFlatPerOrder,
          brokeragePct: cfg.brokeragePct ?? p.brokeragePct,
          sttSellPct: cfg.sttSellPct ?? p.sttSellPct,
          exchangeTxnPct: cfg.exchangeTxnPct ?? p.exchangeTxnPct,
          sebiFlatPerCr: cfg.sebiFlatPerCr ?? p.sebiFlatPerCr,
          stampBuyPct: cfg.stampBuyPct ?? p.stampBuyPct,
          gstPct: cfg.gstPct ?? p.gstPct,
        };
      }
    }

    const turnover = input.buyValue + input.sellValue;

    // Brokerage per executed order: min(flat, pct * order value)
    const brokerage =
      Math.min(
        p.brokerageFlatPerOrder,
        Math.max(p.brokeragePct * input.buyValue, 0)
      ) +
      Math.min(p.brokerageFlatPerOrder, p.brokeragePct * input.sellValue);

    // STT: intraday equity — sell side only
    const stt = p.sttSellPct * input.sellValue;

    // Exchange transaction charges on both sides
    const exchangeCharges = p.exchangeTxnPct * turnover;

    // SEBI charges: ₹ per crore of turnover
    const sebiCharges = (turnover / 1e7) * p.sebiFlatPerCr;

    // Stamp duty: buy side only
    const stampDuty = p.stampBuyPct * input.buyValue;

    // GST on brokerage + exchange txn + SEBI
    const gst = p.gstPct * (brokerage + exchangeCharges + sebiCharges);

    const round2 = (n: number) => Math.round(n * 100) / 100;
    const b = {
      brokerage: round2(brokerage),
      stt: round2(stt),
      exchangeCharges: round2(exchangeCharges),
      sebiCharges: round2(sebiCharges),
      stampDuty: round2(stampDuty),
      gst: round2(gst),
    };
    return {
      ...b,
      total: round2(Object.values(b).reduce((a, n) => a + n, 0)),
    };
  }
}
