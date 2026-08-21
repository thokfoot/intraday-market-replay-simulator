export interface MarketCandle {
  timestamp: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: bigint;
  oi?: bigint;
  timeframe: string;
}

export interface Instrument {
  id: string;
  symbol: string;
  name: string;
  exchange: string;
  segment: string;
  lotSize: number;
  tickSize: number;
  isActive: boolean;
  metadata: Record<string, unknown>;
}

export interface TradingSession {
  id: string;
  instrumentId: string;
  date: Date;
  startTime: Date;
  endTime: Date;
  timezone: string;
  status: SessionStatus;
  expectedCandles: number;
  actualCandles: number;
  qualityScore: number;
  dataProvider: string;
  dataDownloadedAt?: Date;
  rawDataHash?: string;
}

export enum SessionStatus {
  PENDING = 'PENDING',
  COMPLETE = 'COMPLETE',
  INCOMPLETE = 'INCOMPLETE',
  LIVE = 'LIVE',
  FAILED = 'FAILED',
}

export interface DataQualityReport {
  id: string;
  sessionId: string;
  status: DataQualityStatus;
  checks: QualityCheck[];
  missingTimestamps: Date[];
  duplicateTimestamps: Date[];
  invalidCandles: InvalidCandle[];
  suspiciousGaps: SuspiciousGap[];
  score: number;
}

export enum DataQualityStatus {
  PASSED = 'PASSED',
  FAILED = 'FAILED',
  WARNING = 'WARNING',
}

export interface QualityCheck {
  name: string;
  passed: boolean;
  message?: string;
  details?: Record<string, unknown>;
}

export interface InvalidCandle {
  timestamp: Date;
  issues: string[];
}

export interface SuspiciousGap {
  startTime: Date;
  endTime: Date;
  expectedCandles: number;
  actualCandles: number;
}

export interface ReplayState {
  id: string;
  userId: string;
  sessionId: string;
  startCapital: number;
  currentCapital: number;
  replayDatetime: Date;
  speed: number;
  isActive: boolean;
  isCompleted: boolean;
  settings: ReplaySettings;
}

export interface ReplaySettings {
  slippage: number;
  chargesProfileId: string;
  riskLimits: RiskLimits;
  executionModel: ExecutionModel;
}

export interface RiskLimits {
  maxRiskPerTrade: number;
  maxDailyLoss: number;
  maxTrades: number;
  maxPositionSize: number;
  maxLeverage: number;
  squareOffTime: string;
}

export enum ExecutionModel {
  CONSERVATIVE = 'CONSERVATIVE',
  OPTIMISTIC = 'OPTIMISTIC',
  OPEN_FIRST = 'OPEN_FIRST',
  CLOSE_FIRST = 'CLOSE_FIRST',
}

export interface Order {
  id: string;
  replaySessionId: string;
  instrumentId: string;
  side: OrderSide;
  type: OrderType;
  quantity: number;
  price?: number;
  stopPrice?: number;
  status: OrderStatus;
  filledQuantity: number;
  avgFillPrice?: number;
  slPrice?: number;
  targetPrice?: number;
  placedAt: Date;
  filledAt?: Date;
  cancelledAt?: Date;
}

export enum OrderSide {
  BUY = 'BUY',
  SELL = 'SELL',
}

export enum OrderType {
  MARKET = 'MARKET',
  LIMIT = 'LIMIT',
  STOP = 'STOP',
  STOP_LIMIT = 'STOP_LIMIT',
}

export enum OrderStatus {
  PENDING = 'PENDING',
  FILLED = 'FILLED',
  PARTIAL = 'PARTIAL',
  CANCELLED = 'CANCELLED',
  REJECTED = 'REJECTED',
  EXPIRED = 'EXPIRED',
}

export interface Position {
  id: string;
  replaySessionId: string;
  instrumentId: string;
  side: PositionSide;
  quantity: number;
  avgEntryPrice: number;
  currentPrice: number;
  unrealizedPnl: number;
  realizedPnl: number;
  marginUsed: number;
  slPrice?: number;
  targetPrice?: number;
  openedAt: Date;
  closedAt?: Date;
  isClosed: boolean;
}

export enum PositionSide {
  LONG = 'LONG',
  SHORT = 'SHORT',
}

export interface Trade {
  id: string;
  userId: string;
  replaySessionId: string;
  orderId?: string;
  positionId?: string;
  instrumentId: string;
  side: OrderSide;
  quantity: number;
  entryPrice: number;
  exitPrice?: number;
  pnl: number;
  charges: number;
  netPnl: number;
  entryTime: Date;
  exitTime?: Date;
  duration?: number;
  tags: string[];
  notes?: string;
}

export interface PortfolioSnapshot {
  timestamp: Date;
  totalCapital: number;
  availableCapital: number;
  usedMargin: number;
  unrealizedPnl: number;
  realizedPnl: number;
  totalPnl: number;
  openPositions: number;
}

export interface TradeJournalEntry {
  id: string;
  userId: string;
  replaySessionId?: string;
  tradeId?: string;
  action: TradeAction;
  reason?: string;
  setup?: string;
  confidence?: number;
  emotion?: string;
  mistake?: string;
  notes?: string;
  tags: string[];
}

export enum TradeAction {
  BUY = 'BUY',
  SELL = 'SELL',
  WAIT = 'WAIT',
}

export interface BrokerProfile {
  id: string;
  name: string;
  brokerage: BrokerageConfig;
  stt: ChargeConfig;
  exchangeCharges: ChargeConfig;
  gst: ChargeConfig;
  sebiCharges: ChargeConfig;
  stampDuty: ChargeConfig;
  otherCharges: ChargeConfig;
}

export interface BrokerageConfig {
  type: 'PERCENTAGE' | 'FLAT' | 'TIERED';
  value: number;
  min?: number;
  max?: number;
  tiers?: TieredCharge[];
}

export interface ChargeConfig {
  type: 'PERCENTAGE' | 'FLAT';
  value: number;
}

export interface TieredCharge {
  minValue: number;
  maxValue: number;
  charge: number;
}

export interface ChargeBreakdown {
  brokerage: number;
  stt: number;
  exchangeCharges: number;
  gst: number;
  sebiCharges: number;
  stampDuty: number;
  otherCharges: number;
  total: number;
}

export interface PerformanceMetrics {
  startingCapital: number;
  endingCapital: number;
  grossPnl: number;
  charges: number;
  netPnl: number;
  returnPercent: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  avgWin: number;
  avgLoss: number;
  riskRewardRatio: number;
  profitFactor: number;
  maxDrawdown: number;
  largestWin: number;
  largestLoss: number;
  avgHoldingTime: number;
  bestTrade: Trade | null;
  worstTrade: Trade | null;
  longPnl: number;
  shortPnl: number;
  equityCurve: EquityPoint[];
  drawdownCurve: EquityPoint[];
}

export interface EquityPoint {
  timestamp: Date;
  value: number;
}

export interface LearningScore {
  executionDiscipline: number;
  riskManagement: number;
  ruleAdherence: number;
  overtrading: number;
  avgRiskReward: number;
  stopLossDiscipline: number;
  overall: number;
}

export interface MarketDataProvider {
  getHistoricalData(params: HistoricalDataParams): Promise<MarketCandle[]>;
  getInstruments(): Promise<Instrument[]>;
  validateConnection(): Promise<boolean>;
}

export interface HistoricalDataParams {
  instrumentId: string;
  from: Date;
  to: Date;
  timeframe: string;
}

export interface MarketCalendarEntry {
  exchange: string;
  date: Date;
  isHoliday: boolean;
  startTime: Date;
  endTime: Date;
  specialNote?: string;
}