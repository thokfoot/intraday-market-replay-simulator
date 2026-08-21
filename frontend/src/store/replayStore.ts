import { create } from 'zustand';
import { api, type Candle, type ReplayState, type PositionDto, type TradeDto } from '../services/api';

export type Speed = 0.25 | 0.5 | 1 | 2 | 5 | 10 | 25 | 50;

interface ReplayStore {
  replayId: string | null;
  state: ReplayState | null;
  candles: Candle[];
  positions: PositionDto[];
  trades: TradeDto[];
  speed: Speed;
  playing: boolean;
  timer: number | null;
  indicators: { VWAP: boolean; EMA9: boolean; EMA20: boolean; RSI14: boolean };
  indicatorData: Record<string, { timestamp: string; value: number }[]>;
  setReplayId: (id: string) => void;
  setSpeed: (s: Speed) => void;
  togglePlay: () => void;
  refresh: () => Promise<void>;
  advance: (steps: number) => Promise<void>;
  startAuto: () => void;
  stopAuto: () => void;
  reset: () => Promise<void>;
  placeOrder: (p: {
    side: 'BUY' | 'SELL';
    type: 'MARKET' | 'LIMIT' | 'STOP' | 'STOP_LIMIT';
    quantity: number;
    price?: number;
    stopPrice?: number;
    slPrice?: number;
    targetPrice?: number;
  }) => Promise<void>;
  loadIndicators: () => Promise<void>;
}

export const useReplayStore = create<ReplayStore>((set, get) => ({
  replayId: null,
  state: null,
  candles: [],
  positions: [],
  trades: [],
  speed: 1,
  playing: false,
  timer: null,
  indicators: { VWAP: true, EMA9: false, EMA20: true, RSI14: false },
  indicatorData: {},

  setReplayId: id => set({ replayId: id }),
  setSpeed: s => {
    set({ speed: s });
    if (get().playing) {
      get().stopAuto();
      get().startAuto();
    }
  },
  togglePlay: () => {
    if (get().playing) get().stopAuto();
    else get().startAuto();
  },

  refresh: async () => {
    const id = get().replayId;
    if (!id) return;
    const [state, candles, positions, trades] = await Promise.all([
      api.get(`/replay/${id}/state`).then(r => r.data),
      api.get(`/replay/${id}/candles?window=375&timeframe=1m`).then(r => r.data),
      api.get(`/replay/${id}/positions`).then(r => r.data),
      api.get(`/replay/${id}/trades`).then(r => r.data),
    ]);
    set({ state, candles, positions, trades });
    await get().loadIndicators();
  },

  advance: async steps => {
    const id = get().replayId;
    if (!id) return;
    try {
      await api.post(`/replay/${id}/advance`, { steps });
      await get().refresh();
    } catch {
      get().stopAuto();
    }
  },

  startAuto: () => {
    get().stopAuto();
    const ms = Math.max(1000 / get().speed, 40);
    const t = window.setInterval(() => {
      const st = get().state;
      if (st?.isCompleted) {
        get().stopAuto();
        return;
      }
      get().advance(1);
    }, ms);
    set({ timer: t, playing: true });
  },

  stopAuto: () => {
    const t = get().timer;
    if (t) clearInterval(t);
    set({ timer: null, playing: false });
  },

  reset: async () => {
    const id = get().replayId;
    if (!id) return;
    get().stopAuto();
    await api.post(`/replay/${id}/reset`);
    await get().refresh();
  },

  placeOrder: async p => {
    const id = get().replayId;
    if (!id) return;
    await api.post(`/replay/${id}/orders`, p);
    await get().refresh();
  },

  loadIndicators: async () => {
    const id = get().replayId;
    const ind = get().indicators;
    if (!id) return;
    const names = Object.entries(ind)
      .filter(([, on]) => on)
      .map(([n]) => n);
    if (names.length === 0) {
      set({ indicatorData: {} });
      return;
    }
    const data = await api
      .get(`/replay/${id}/indicators?names=${names.join(',')}`)
      .then(r => r.data);
    // serialize to plain numbers/strings for charting
    const out: Record<string, { timestamp: string; value: number }[]> = {};
    for (const k of Object.keys(data)) {
      out[k] = (data[k] as { timestamp: string; value: number }[]).map(p => ({
        timestamp: new Date(p.timestamp).toISOString(),
        value: Number(p.value),
      }));
    }
    set({ indicatorData: out });
  },
}));