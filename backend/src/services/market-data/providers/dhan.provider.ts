import axios, { AxiosInstance } from 'axios';
import type { MarketDataProvider, HistoricalDataParams, MarketCandle, Instrument, MarketCalendarEntry } from '../../../types';
import { BaseMarketDataProvider, FileMarketDataProvider } from './base.provider';
import { config } from '../../../config';

interface DhanHistoricalResponse {
  data: {
    open: number[];
    high: number[];
    low: number[];
    close: number[];
    volume: number[];
    timestamp: number[];
    oi?: number[];
  };
  s: string;
}

interface DhanInstrument {
  security_id: string;
  symbol: string;
  exchange: string;
  segment: string;
  instrument_type: string;
  lot_size: number;
  tick_size: number;
}

export class DhanMarketDataProvider extends BaseMarketDataProvider implements MarketDataProvider {
  private client: AxiosInstance;
  private instrumentsCache: Instrument[] = [];

  constructor() {
    super();
    this.client = axios.create({
      baseURL: config.dhan.baseUrl,
      headers: {
        'Content-Type': 'application/json',
        'access-token': config.dhan.accessToken,
        'client-id': config.dhan.clientId,
      },
      timeout: 30000,
    });
  }

  async getHistoricalData(params: HistoricalDataParams): Promise<MarketCandle[]> {
    const fromTimestamp = Math.floor(params.from.getTime() / 1000);
    const toTimestamp = Math.floor(params.to.getTime() / 1000);

    const response = await this.client.post<DhanHistoricalResponse>('/v2/charts/intraday', {
      securityId: params.instrumentId,
      exchangeSegment: 'NSE_EQ',
      instrumentType: 'EQUITY',
      fromDate: this.formatDate(params.from),
      toDate: this.formatDate(params.to),
      interval: this.mapTimeframe(params.timeframe),
    });

    if (response.data.s !== 'ok' || !response.data.data) {
      throw new Error('Failed to fetch historical data from DhanHQ');
    }

    const { open, high, low, close, volume, timestamp, oi } = response.data.data;
    const candles: MarketCandle[] = [];

    for (let i = 0; i < timestamp.length; i++) {
      const candleTime = new Date(timestamp[i] * 1000);
      if (candleTime >= params.from && candleTime <= params.to) {
        candles.push({
          timestamp: candleTime,
          open: open[i],
          high: high[i],
          low: low[i],
          close: close[i],
          volume: BigInt(volume[i]),
          oi: oi ? BigInt(oi[i]) : undefined,
          timeframe: params.timeframe,
        });
      }
    }

    return candles;
  }

  async getInstruments(): Promise<Instrument[]> {
    if (this.instrumentsCache.length > 0) {
      return this.instrumentsCache;
    }

    const response = await this.client.get<DhanInstrument[]>('/v2/instruments/all');
    
    this.instrumentsCache = response.data
      .filter(inst => inst.exchange === 'NSE' && inst.segment === 'EQ')
      .map(inst => ({
        id: inst.security_id,
        symbol: inst.symbol,
        name: inst.symbol,
        exchange: inst.exchange,
        segment: inst.segment,
        lotSize: inst.lot_size,
        tickSize: inst.tick_size,
        isActive: true,
        metadata: { instrumentType: inst.instrument_type },
      }));

    return this.instrumentsCache;
  }

  async validateConnection(): Promise<boolean> {
    try {
      await this.client.get('/v2/fundlimit');
      return true;
    } catch {
      return false;
    }
  }

  async getMarketCalendar(exchange: string, from: Date, to: Date): Promise<MarketCalendarEntry[]> {
    return [];
  }

  private formatDate(date: Date): string {
    return date.toISOString().split('T')[0];
  }

  private mapTimeframe(timeframe: string): number {
    const map: Record<string, number> = {
      '1m': 1,
      '3m': 3,
      '5m': 5,
      '15m': 15,
      '30m': 30,
      '60m': 60,
    };
    return map[timeframe] || 1;
  }
}

export function createMarketDataProvider(type: 'dhan' | 'file', dataPath?: string): MarketDataProvider {
  switch (type) {
    case 'dhan':
      return new DhanMarketDataProvider();
    case 'file':
      if (!dataPath) throw new Error('Data path required for file provider');
      return new FileMarketDataProvider(dataPath);
    default:
      throw new Error(`Unknown provider type: ${type}`);
  }
}
