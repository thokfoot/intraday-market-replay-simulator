import type {
  MarketDataProvider,
  HistoricalDataParams,
  MarketCandle,
  Instrument,
  MarketCalendarEntry,
} from '../../../types';

export abstract class BaseMarketDataProvider implements MarketDataProvider {
  abstract getHistoricalData(params: HistoricalDataParams): Promise<MarketCandle[]>;
  abstract getInstruments(): Promise<Instrument[]>;
  abstract validateConnection(): Promise<boolean>;

  protected normalizeCandle(raw: unknown, timeframe: string): MarketCandle {
    const candle = raw as Record<string, unknown>;
    return {
      timestamp: new Date(candle.timestamp as string | number),
      open: Number(candle.open),
      high: Number(candle.high),
      low: Number(candle.low),
      close: Number(candle.close),
      volume: BigInt(candle.volume as number | string),
      oi: candle.oi ? BigInt(candle.oi as number | string) : undefined,
      timeframe,
    };
  }

  protected validateCandle(candle: MarketCandle): string[] {
    const issues: string[] = [];
    if (candle.open <= 0) issues.push('Invalid open price');
    if (candle.high <= 0) issues.push('Invalid high price');
    if (candle.low <= 0) issues.push('Invalid low price');
    if (candle.close <= 0) issues.push('Invalid close price');
    if (candle.volume < 0) issues.push('Negative volume');
    if (candle.high < Math.max(candle.open, candle.close)) issues.push('High less than open/close');
    if (candle.low > Math.min(candle.open, candle.close)) issues.push('Low greater than open/close');
    return issues;
  }
}

export class FileMarketDataProvider extends BaseMarketDataProvider {
  private dataPath: string;

  constructor(dataPath: string) {
    super();
    this.dataPath = dataPath;
  }

  async getHistoricalData(params: HistoricalDataParams): Promise<MarketCandle[]> {
    const fs = await import('fs/promises');
    const path = await import('path');
    
    const filePath = path.join(this.dataPath, `${params.instrumentId}_${params.timeframe}.csv`);
    const content = await fs.readFile(filePath, 'utf-8');
    
    return this.parseCSV(content, params.timeframe);
  }

  private parseCSV(content: string, timeframe: string): MarketCandle[] {
    const lines = content.trim().split('\n');
    const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
    
    const timestampIdx = headers.findIndex(h => h.includes('time') || h.includes('date'));
    const openIdx = headers.findIndex(h => h.includes('open'));
    const highIdx = headers.findIndex(h => h.includes('high'));
    const lowIdx = headers.findIndex(h => h.includes('low'));
    const closeIdx = headers.findIndex(h => h.includes('close'));
    const volumeIdx = headers.findIndex(h => h.includes('vol'));
    const oiIdx = headers.findIndex(h => h.includes('oi') || h.includes('open_interest'));

    return lines.slice(1).map(line => {
      const values = line.split(',').map(v => v.trim());
      return {
        timestamp: new Date(values[timestampIdx]),
        open: parseFloat(values[openIdx]),
        high: parseFloat(values[highIdx]),
        low: parseFloat(values[lowIdx]),
        close: parseFloat(values[closeIdx]),
        volume: BigInt(parseFloat(values[volumeIdx])),
        oi: oiIdx >= 0 ? BigInt(parseFloat(values[oiIdx])) : undefined,
        timeframe,
      };
    });
  }

  async getInstruments(): Promise<Instrument[]> {
    const fs = await import('fs/promises');
    const path = await import('path');
    
    const files = await fs.readdir(this.dataPath);
    const instruments: Instrument[] = [];
    
    for (const file of files) {
      if (file.endsWith('.csv')) {
        const symbol = file.replace(/\.csv$/, '').split('_')[0];
        instruments.push({
          id: symbol,
          symbol,
          name: symbol,
          exchange: 'NSE',
          segment: 'EQUITY',
          lotSize: 1,
          tickSize: 0.05,
          isActive: true,
          metadata: {},
        });
      }
    }
    
    return instruments;
  }

  async validateConnection(): Promise<boolean> {
    const fs = await import('fs/promises');
    try {
      await fs.access(this.dataPath);
      return true;
    } catch {
      return false;
    }
  }

  async getMarketCalendar(exchange: string, from: Date, to: Date): Promise<MarketCalendarEntry[]> {
    return [];
  }
}
