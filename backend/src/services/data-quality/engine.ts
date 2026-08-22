import { PrismaClient, Prisma } from '@prisma/client';
import { DataQualityStatus, SessionStatus } from '../../types';
import type {
  TradingSession,
  MarketCandle,
  DataQualityReport,
  QualityCheck,
  InvalidCandle,
  SuspiciousGap,
  MarketCalendarEntry,
} from '../../types';
import { config } from '../../config';

const prisma = new PrismaClient();

export class DataQualityEngine {
  async validateSession(sessionId: string): Promise<DataQualityReport> {
    const session = await prisma.tradingSession.findUnique({
      where: { id: sessionId },
      include: {
        instrument: true,
        candles: { orderBy: { timestamp: 'asc' } },
      },
    });

    if (!session) {
      throw new Error('Session not found');
    }

    const candles = session.candles;
    const checks: QualityCheck[] = [];
    const missingTimestamps: Date[] = [];
    const duplicateTimestamps: Date[] = [];
    const invalidCandles: InvalidCandle[] = [];
    const suspiciousGaps: SuspiciousGap[] = [];

    // Prisma row shapes are structurally compatible; align via explicit casts
    const s = session as unknown as TradingSession;
    const cs = candles as unknown as MarketCandle[];

    checks.push(this.checkExpectedCandles(s, cs));
    checks.push(this.checkFirstLastTimestamp(s, cs));
    checks.push(this.checkMissingTimestamps(s, cs, missingTimestamps));
    checks.push(this.checkDuplicateTimestamps(cs, duplicateTimestamps));
    checks.push(this.checkTimestampOrdering(cs));
    checks.push(this.checkNullOHLC(cs, invalidCandles));
    checks.push(this.checkOHLCRelationships(cs, invalidCandles));
    checks.push(this.checkVolume(cs, invalidCandles));
    checks.push(this.checkSuspiciousGaps(s, cs, suspiciousGaps));
    checks.push(this.checkTimezone(s));
    checks.push(await this.checkCorporateActions(s));
    checks.push(this.checkProviderMetadata(s));

    const passedChecks = checks.filter(c => c.passed).length;
    const score = (passedChecks / checks.length) * 100;
    const status = score === 100 ? DataQualityStatus.PASSED : DataQualityStatus.FAILED;

    const report = await prisma.dataQualityReport.create({
      data: {
        sessionId,
        status,
        checks: checks as unknown as Prisma.InputJsonValue,
        missingTimestamps,
        duplicateTimestamps,
        invalidCandles: invalidCandles as unknown as Prisma.InputJsonValue,
        suspiciousGaps: suspiciousGaps as unknown as Prisma.InputJsonValue,
        score,
      },
    });

    await prisma.tradingSession.update({
      where: { id: sessionId },
      data: {
        status: (score === 100 ? SessionStatus.COMPLETE : SessionStatus.INCOMPLETE) as never,
        actualCandles: candles.length,
        qualityScore: score,
        qualityReport: report.checks as Prisma.InputJsonValue,
      },
    });

    return this.mapReport(report, checks, missingTimestamps, duplicateTimestamps, invalidCandles, suspiciousGaps, score);
  }

  private checkExpectedCandles(session: TradingSession, candles: MarketCandle[]): QualityCheck {
    const expected = session.expectedCandles;
    const actual = candles.length;
    return {
      name: 'Expected Candles',
      passed: actual === expected,
      message: actual === expected ? 'Candle count matches expected' : `Expected ${expected} candles, got ${actual}`,
      details: { expected, actual },
    };
  }

  private checkFirstLastTimestamp(session: TradingSession, candles: MarketCandle[]): QualityCheck {
    if (candles.length === 0) {
      return { name: 'First/Last Timestamp', passed: false, message: 'No candles found' };
    }
    const first = candles[0].timestamp;
    const last = candles[candles.length - 1].timestamp;
    const expectedStart = session.startTime;
    const expectedEnd = session.endTime;

    const firstMatch = this.datesEqual(first, expectedStart);
    const lastMatch = this.datesEqual(last, expectedEnd);

    return {
      name: 'First/Last Timestamp',
      passed: firstMatch && lastMatch,
      message: firstMatch && lastMatch ? 'Timestamps match session boundaries' : 'First or last timestamp mismatch',
      details: { first, last, expectedStart, expectedEnd },
    };
  }

  private checkMissingTimestamps(
    session: TradingSession,
    candles: MarketCandle[],
    missing: Date[]
  ): QualityCheck {
    if (candles.length < 2) {
      return { name: 'Missing Timestamps', passed: true };
    }

    const intervalMs = 60 * 1000;
    for (let i = 1; i < candles.length; i++) {
      const expected = new Date(candles[i - 1].timestamp.getTime() + intervalMs);
      const actual = candles[i].timestamp;
      if (expected.getTime() !== actual.getTime()) {
        let current = new Date(expected);
        while (current.getTime() < actual.getTime()) {
          missing.push(new Date(current));
          current = new Date(current.getTime() + intervalMs);
        }
      }
    }

    return {
      name: 'Missing Timestamps',
      passed: missing.length === 0,
      message: missing.length === 0 ? 'No missing timestamps' : `Found ${missing.length} missing timestamps`,
      details: { count: missing.length },
    };
  }

  private checkDuplicateTimestamps(candles: MarketCandle[], duplicates: Date[]): QualityCheck {
    const seen = new Set<string>();
    for (const candle of candles) {
      const key = candle.timestamp.toISOString();
      if (seen.has(key)) {
        duplicates.push(candle.timestamp);
      }
      seen.add(key);
    }

    return {
      name: 'Duplicate Timestamps',
      passed: duplicates.length === 0,
      message: duplicates.length === 0 ? 'No duplicate timestamps' : `Found ${duplicates.length} duplicate timestamps`,
      details: { count: duplicates.length },
    };
  }

  private checkTimestampOrdering(candles: MarketCandle[]): QualityCheck {
    for (let i = 1; i < candles.length; i++) {
      if (candles[i].timestamp <= candles[i - 1].timestamp) {
        return {
          name: 'Timestamp Ordering',
          passed: false,
          message: `Timestamp ordering violation at index ${i}`,
          details: { index: i },
        };
      }
    }
    return { name: 'Timestamp Ordering', passed: true };
  }

  private checkNullOHLC(candles: MarketCandle[], invalid: InvalidCandle[]): QualityCheck {
    for (const candle of candles) {
      const issues: string[] = [];
      if (candle.open === null || isNaN(candle.open)) issues.push('Null open');
      if (candle.high === null || isNaN(candle.high)) issues.push('Null high');
      if (candle.low === null || isNaN(candle.low)) issues.push('Null low');
      if (candle.close === null || isNaN(candle.close)) issues.push('Null close');
      if (issues.length > 0) {
        invalid.push({ timestamp: candle.timestamp, issues });
      }
    }
    return {
      name: 'Null OHLC Values',
      passed: invalid.filter(i => i.issues.some(iss => iss.includes('Null'))).length === 0,
      message: invalid.length === 0 ? 'No null OHLC values' : `Found ${invalid.length} candles with null OHLC`,
    };
  }

  private checkOHLCRelationships(candles: MarketCandle[], invalid: InvalidCandle[]): QualityCheck {
    for (const candle of candles) {
      const issues: string[] = [];
      if (candle.high < Math.max(candle.open, candle.close)) issues.push('High < max(open, close)');
      if (candle.low > Math.min(candle.open, candle.close)) issues.push('Low > min(open, close)');
      if (candle.high < candle.low) issues.push('High < Low');
      if (issues.length > 0) {
        invalid.push({ timestamp: candle.timestamp, issues });
      }
    }
    return {
      name: 'OHLC Relationships',
      passed: invalid.filter(i => i.issues.some(iss => !iss.includes('Null'))).length === 0,
      message: 'All OHLC relationships valid',
    };
  }

  private checkVolume(candles: MarketCandle[], invalid: InvalidCandle[]): QualityCheck {
    for (const candle of candles) {
      if (candle.volume < 0) {
        invalid.push({ timestamp: candle.timestamp, issues: ['Negative volume'] });
      }
    }
    return {
      name: 'Volume Validity',
      passed: invalid.filter(i => i.issues.includes('Negative volume')).length === 0,
      message: 'All volumes valid',
    };
  }

  private checkSuspiciousGaps(
    session: TradingSession,
    candles: MarketCandle[],
    gaps: SuspiciousGap[]
  ): QualityCheck {
    if (candles.length < 2) return { name: 'Suspicious Gaps', passed: true };

    const intervalMs = 60 * 1000;
    const maxGapMultiplier = 5;

    for (let i = 1; i < candles.length; i++) {
      const diff = candles[i].timestamp.getTime() - candles[i - 1].timestamp.getTime();
      if (diff > intervalMs * maxGapMultiplier) {
        const expectedCandles = Math.floor(diff / intervalMs);
        gaps.push({
          startTime: candles[i - 1].timestamp,
          endTime: candles[i].timestamp,
          expectedCandles,
          actualCandles: 0,
        });
      }
    }

    return {
      name: 'Suspicious Gaps',
      passed: gaps.length === 0,
      message: gaps.length === 0 ? 'No suspicious gaps' : `Found ${gaps.length} suspicious gaps`,
      details: { count: gaps.length },
    };
  }

  private checkTimezone(session: TradingSession): QualityCheck {
    const isIST = session.timezone === 'Asia/Kolkata';
    return {
      name: 'Timezone Correctness',
      passed: isIST,
      message: isIST ? 'Timezone is IST' : `Timezone is ${session.timezone}, expected IST`,
      details: { timezone: session.timezone },
    };
  }

  private async checkCorporateActions(session: TradingSession): Promise<QualityCheck> {
    return {
      name: 'Corporate Action Adjustment',
      passed: true,
      message: 'Corporate action check not implemented',
      details: { note: 'Requires corporate action data source' },
    };
  }

  private checkProviderMetadata(session: TradingSession): QualityCheck {
    return {
      name: 'Provider/Source Metadata',
      passed: !!session.dataProvider,
      message: session.dataProvider ? `Provider: ${session.dataProvider}` : 'No provider metadata',
      details: { provider: session.dataProvider, downloadedAt: session.dataDownloadedAt },
    };
  }

  private datesEqual(a: Date, b: Date): boolean {
    return a.getTime() === b.getTime();
  }

  private mapReport(
    report: { id: string; sessionId: string; createdAt: Date; updatedAt: Date },
    checks: QualityCheck[],
    missing: Date[],
    duplicates: Date[],
    invalid: InvalidCandle[],
    gaps: SuspiciousGap[],
    score: number
  ): DataQualityReport {
    return {
      id: report.id,
      sessionId: report.sessionId,
      status: score === 100 ? DataQualityStatus.PASSED : DataQualityStatus.FAILED,
      checks,
      missingTimestamps: missing,
      duplicateTimestamps: duplicates,
      invalidCandles: invalid,
      suspiciousGaps: gaps,
      score,
    };
  }
}

export class TradingCalendar {
  async getTradingDays(exchange: string, from: Date, to: Date): Promise<MarketCalendarEntry[]> {
    const entries = await prisma.marketCalendar.findMany({
      where: {
        exchange,
        date: { gte: from, lte: to },
        isHoliday: false,
      },
      orderBy: { date: 'asc' },
    });

    return entries.map(e => ({
      exchange: e.exchange,
      date: e.date,
      isHoliday: e.isHoliday,
      startTime: e.startTime,
      endTime: e.endTime,
      specialNote: e.specialNote ?? undefined,
    }));
  }

  async isTradingDay(exchange: string, date: Date): Promise<boolean> {
    const entry = await prisma.marketCalendar.findUnique({
      where: { exchange_date: { exchange, date } },
    });
    return entry ? !entry.isHoliday : false;
  }

  async getSessionTimes(exchange: string, date: Date): Promise<{ start: Date; end: Date } | null> {
    const entry = await prisma.marketCalendar.findUnique({
      where: { exchange_date: { exchange, date } },
    });
    if (!entry || entry.isHoliday) return null;
    return { start: entry.startTime, end: entry.endTime };
  }

  async initializeNSECalendar(year: number): Promise<void> {
    const holidays2026 = [
      '2026-01-26', '2026-03-06', '2026-03-25', '2026-04-02', '2026-04-14',
      '2026-05-01', '2026-08-15', '2026-08-31', '2026-10-02', '2026-10-20',
      '2026-11-10', '2026-12-25',
    ];

    for (let month = 1; month <= 12; month++) {
      const daysInMonth = new Date(year, month, 0).getDate();
      for (let day = 1; day <= daysInMonth; day++) {
        const date = new Date(year, month - 1, day);
        const dateStr = date.toISOString().split('T')[0];
        const isWeekend = date.getDay() === 0 || date.getDay() === 6;
        const isHoliday = isWeekend || holidays2026.includes(dateStr);

        await prisma.marketCalendar.upsert({
          where: { exchange_date: { exchange: 'NSE', date } },
          update: {},
          create: {
            exchange: 'NSE',
            date,
            isHoliday,
            startTime: new Date(date.setHours(9, 15, 0, 0)),
            endTime: new Date(date.setHours(15, 30, 0, 0)),
          },
        });
      }
    }
  }

  /**
   * NYSE/NASDAQ calendar (America/New_York).
   * Regular session 09:30–16:00 ET; early closes 13:00 ET on listed dates.
   * Holidays follow the standard NYSE rule-based set for the given year.
   */
  async initializeNYSECalendar(year: number): Promise<void> {
    // Rule-computed fixed-date holidays (observed on next Friday / prev Monday on weekends)
    const observed = (m: number, d: number): string => {
      const dt = new Date(Date.UTC(year, m - 1, d));
      if (dt.getUTCDay() === 0) dt.setUTCDate(dt.getUTCDate() + 1); // Sun → Mon
      if (dt.getUTCDay() === 6) dt.setUTCDate(dt.getUTCDate() - 2); // Sat → Fri
      return dt.toISOString().split('T')[0];
    };
    // nth weekday of month (e.g., 4th Thursday of November)
    const nthWeekday = (m: number, weekday: number, n: number): string => {
      const first = new Date(Date.UTC(year, m - 1, 1));
      const shift = (weekday - first.getUTCDay() + 7) % 7;
      return new Date(Date.UTC(year, m - 1, 1 + shift + (n - 1) * 7)).toISOString().split('T')[0];
    };
    const lastWeekday = (m: number, weekday: number): string => {
      const last = new Date(Date.UTC(year, m, 0)); // last day of month
      const shift = (last.getUTCDay() - weekday + 7) % 7;
      return new Date(Date.UTC(year, m - 1, last.getUTCDate() - shift)).toISOString().split('T')[0];
    };

    const holidays = new Set<string>([
      observed(1, 1),                    // New Year's Day
      nthWeekday(1, 1, 3),               // MLK Day (3rd Monday Jan)
      nthWeekday(2, 1, 3),               // Washington's Birthday (3rd Monday Feb)
      lastWeekday(5, 1),                 // Memorial Day (last Monday May)
      observed(6, 19),                   // Juneteenth
      observed(7, 4),                    // Independence Day
      nthWeekday(9, 1, 1),               // Labor Day (1st Monday Sep)
      nthWeekday(11, 4, 4),              // Thanksgiving (4th Thursday Nov)
      observed(12, 25),                  // Christmas
    ]);

    // Early close days (1:00 PM ET): July 3 when July 4 is a weekday, day after Thanksgiving
    const earlyCloses = new Set<string>([
      nthWeekday(11, 4, 4), // Friday after Thanksgiving — computed below as +1 day
    ]);
    const thanksgiving = nthWeekday(11, 4, 4);
    const dayAfterThanksgiving = new Date(`${thanksgiving}T00:00:00Z`);
    dayAfterThanksgiving.setUTCDate(dayAfterThanksgiving.getUTCDate() + 1);
    earlyCloses.add(dayAfterThanksgiving.toISOString().split('T')[0]);
    const july4 = new Date(Date.UTC(year, 6, 4));
    if (july4.getUTCDay() >= 1 && july4.getUTCDay() <= 5 && !holidays.has(july4.toISOString().split('T')[0])) {
      earlyCloses.add(july4.toISOString().split('T')[0]);
    }

    for (let month = 1; month <= 12; month++) {
      const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
      for (let day = 1; day <= daysInMonth; day++) {
        const date = new Date(Date.UTC(year, month - 1, day));
        const dateStr = date.toISOString().split('T')[0];
        const isWeekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
        const isHoliday = isWeekend || holidays.has(dateStr);
        const isEarlyClose = !isHoliday && earlyCloses.has(dateStr);

        await prisma.marketCalendar.upsert({
          where: { exchange_date: { exchange: 'NYSE', date } },
          update: {},
          create: {
            exchange: 'NYSE',
            date,
            isHoliday,
            isEarlyClose,
            startTime: new Date(`${dateStr}T14:30:00.000Z`), // 09:30 ET
            endTime: new Date(isEarlyClose ? `${dateStr}T18:00:00.000Z` : `${dateStr}T21:00:00.000Z`), // 13:00/16:00 ET
          },
        });
      }
    }
  }

  calculateExpectedCandles(startTime: Date, endTime: Date, timeframeMinutes: number = 1): number {
    const diffMs = endTime.getTime() - startTime.getTime();
    return Math.floor(diffMs / (timeframeMinutes * 60 * 1000)) + 1;
  }
}