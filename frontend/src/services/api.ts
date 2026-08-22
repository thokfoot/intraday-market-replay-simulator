import axios from 'axios';

export const api = axios.create({ baseURL: '/api' });

const TOKEN_KEY = 'mr_token';

export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

api.interceptors.request.use(cfg => {
  const t = localStorage.getItem(TOKEN_KEY);
  if (t) cfg.headers.Authorization = `Bearer ${t}`;
  return cfg;
});

api.interceptors.response.use(
  r => r,
  err => {
    if (err.response?.status === 401 && location.pathname !== '/login') {
      setToken(null);
      location.href = '/login';
    }
    return Promise.reject(err);
  }
);

export interface Candle {
  timestamp: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ReplayState {
  replayId: string;
  replayDatetime: string;
  isCompleted: boolean;
  isActive: boolean;
  capital: number;
  startCapital: number;
  unrealizedPnl: number;
  ltp: number | null;
  instrument: string;
  date: string;
}

export interface PositionDto {
  id: string;
  side: 'LONG' | 'SHORT';
  quantity: number;
  avgEntryPrice: number;
  currentPrice: number;
  unrealizedPnl: number;
  realizedPnl: number;
  slPrice: number | null;
  targetPrice: number | null;
  openedAt: string;
  isClosed: boolean;
}

export interface TradeDto {
  id: string;
  side: 'BUY' | 'SELL';
  quantity: number;
  entryPrice: number;
  exitPrice: number | null;
  pnl: number;
  charges: number;
  netPnl: number;
  entryTime: string;
  exitTime: string | null;
}

export interface PerfDto {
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
  longPnl: number;
  shortPnl: number;
  equityCurve: { timestamp: string; value: number }[];
  drawdownCurve: { timestamp: string; value: number }[];
}
export interface MarketInfo {
  market: 'INDIA' | 'USA';
  label: string;
  flag: string;
  exchanges: string[];
  currency: string;
  timezone: string;
  providerConfigured: boolean;
  note: string | null;
}

export interface InstrumentDto {
  id: string;
  symbol: string;
  name: string;
  market: 'INDIA' | 'USA';
  exchange: string;
  instrumentType?: string;
  currency?: string;
  verifiedDays?: number;
}

export interface ScannerRow {
  symbol: string;
  name: string;
  exchange: string;
  instrumentType: string;
  currency: string;
  ltp: number;
  changePct: number | null;
  volume: number;
  relVolume: number | null;
  vwap: number | null;
  distFromVwapPct: number | null;
  ema9AboveEma20: boolean | null;
  rsi14: number | null;
  dayHigh: number;
  dayLow: number;
  newDayHigh: boolean;
  newDayLow: boolean;
  orbBreakout: 'UP' | 'DOWN' | null;
  volumeSurge: boolean;
}
