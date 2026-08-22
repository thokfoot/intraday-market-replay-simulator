# Intraday Market Replay & Paper Trading Simulator

A production-grade web application that lets you re-experience a completed trading day exactly as it happened — **without ever seeing future data** — and practice paper trading against real historical 1-minute OHLCV candles with deterministic order execution, SL/Target handling, brokerage charges, P&L, trade journal and performance analytics.

> **Disclaimer.** This is an educational paper-trading simulator. It does not place real orders and does not guarantee real-world execution. Historical 1-minute OHLCV data cannot reconstruct every tick/order-book event inside a candle; actual live execution may differ because of latency, spread, slippage, partial fills, market impact, queue position, exchange and broker behaviour. The system is *designed to minimize differences from historical market behaviour using verified data and deterministic execution assumptions* — it is **not** "100% identical to live trading".

---

## What it does

- **Historical replay (Mode A):** pick a verified trading day + instrument, start at market open, and advance candle-by-candle or at 0.25x–50x speed. Only information at or before the current replay timestamp is ever sent to your browser — enforced server-side.
- **Two markets:** 🇮🇳 India (NSE indices/stocks) and 🇺🇸 USA (NYSE/NASDAQ/Arca indices, ETFs, stocks). The US instrument master ships metadata-only; US candles require configuring a real data provider (`US_DATA_PROVIDER`) — the UI shows *"US historical data provider not configured"* and **NO VERIFIED DATA** rather than fabricating anything.
- **Instrument search:** autocomplete across symbol/company name with type filters (INDEX / STOCK / ETF) and per-instrument verified-data availability.
- **Historical market scanner:** at any replay moment, scan all verified instruments in the market for LTP, change %, relative volume, VWAP distance, EMA9/20 status, RSI(14), ORB breakout, new day high/low and volume surge — all computed strictly from candles ≤ replay time.
- **Paper trading:** BUY/SELL/WAIT with MARKET / LIMIT / STOP / STOP-LIMIT orders, optional SL & Target, configurable slippage, realistic charge computation, capital tracking, positions and trade history.
- **Learning tools:** trade journal with behavioural tags (FOMO, REVENGE, RULE_BREAK…), end-of-day performance report (win rate, profit factor, max drawdown, equity curve), and a strict "only 100%-complete days are replayable" data-quality gate per instrument.

## Architecture

```
┌──────────────┐   HTTPS    ┌─────────────────────────────┐      ┌──────────────┐
│   Frontend   │──────────▶ │  Backend (Express + TS)     │────▶ │ PostgreSQL   │
│ React+Vite   │            │  ├─ REST API (/api)         │      │ (Prisma ORM) │
│ lightweight- │◀────────── │  ├─ Replay engine (cutoff)  │      └──────────────┘
│ charts       │   JSON     │  ├─ Paper-trading engine    │
└──────────────┘            │  ├─ Data-quality engine     │
                            │  └─ Provider abstraction    │◀──── DhanHQ API / CSV files
                            └─────────────────────────────┘
```

- **Backend:** Node.js 20+, TypeScript, Express, Prisma ORM, PostgreSQL.
- **Frontend:** React 18, Vite, TradingView `lightweight-charts`, Zustand.
- **Providers:** `MarketDataProvider` interface with `DhanMarketDataProvider` and `FileMarketDataProvider` implementations. Secrets stay server-side only.

## Data source

1. **DhanHQ V2** (`DhanMarketDataProvider`) — minute OHLCV via `/v2/charts/intraday`. Configure with env vars:
   - `DHAN_CLIENT_ID`
   - `DHAN_ACCESS_TOKEN`
2. **CSV import** (`FileMarketDataProvider`) — for legally obtained historical data placed in `DATA_DIR` as `<SYMBOL>_1m.csv` with timestamp/open/high/low/close/volume columns.
3. **Synthetic dev generator** — the seed script creates clearly-marked synthetic sessions so the app is fully usable without any data license. Never use synthetic data for real practice.

### Data licensing

Raw provider/exchange data is usually **not redistributable**. This project therefore keeps raw datasets private (server-side storage only; nothing committed to Git) and serves authorized replay windows to authenticated users. Check your provider's terms before deploying publicly.

**Provider status by market:**
- **India:** file/synthetic-dev pipeline works out of the box; wire `DhanMarketDataProvider` with `DHAN_CLIENT_ID`/`DHAN_ACCESS_TOKEN` for real NSE data.
- **USA:** no provider is configured by default. Set `US_DATA_PROVIDER=<name>` plus provider credentials when you have a licensed source (e.g., Polygon.io, Alpaca). Until then US instruments show metadata and `NO VERIFIED DATA`; the API refuses to create US replays (tested).

## How to run locally

Prerequisites: Node.js 20+, PostgreSQL 14+.

```bash
# 1. Database
createdb market_replay

# 2. Backend
cd backend
cp ../.env.example .env          # edit DATABASE_URL + JWT_SECRET
npm install
npx prisma db push
npx tsx prisma/seed.ts           # instruments + synthetic dev sessions
npx tsx scripts/validate-sessions.ts   # run data-quality engine → marks COMPLETE
npm run build
node dist/index.js               # serves API + built frontend on :4000

# 3. Frontend (dev mode with HMR)
cd ../frontend
npm install
npm run dev                      # http://localhost:3000 (proxies /api → :4000)

# Production single-origin
cd frontend && npm run build     # backend auto-serves frontend/dist
```

Open http://localhost:4000 → register → choose a verified day → Start Replay.

## How historical data is validated

Every session passes through the **Data Quality Engine**, which checks:

| Check | Failure ⇒ |
|---|---|
| expected vs actual candle count | INCOMPLETE |
| first/last timestamp match session boundaries | INCOMPLETE |
| missing timestamps (gap scan at 1-minute cadence) | INCOMPLETE |
| duplicate timestamps | INCOMPLETE |
| timestamp ordering | INCOMPLETE |
| null/NaN OHLC | INCOMPLETE |
| OHLC relationships (high ≥ max(o,c), low ≤ min(o,c)) | INCOMPLETE |
| negative volume | INCOMPLETE |
| suspicious gaps (>5× interval) | flagged |
| timezone correctness (IST) | INCOMPLETE |

Score = passed checks / total × 100. **Replayable requires exactly 100%** — no rounding of 99.9%. Missing data is never interpolated, forward-filled, copied or repaired silently. Raw payloads are stored immutably with a SHA-256 hash before normalization.

## How replay works

The backend stores `replay_datetime` per session. Every read path filters `timestamp <= replay_datetime` in SQL. Derived timeframes (3m/5m/15m…) are aggregated server-side from already-visible base candles only. Indicators (VWAP, EMA, SMA, RSI, ORB, pivots) are computed strictly from visible candles. "Jump to time" can move backward but never forward past current time (use Advance).

### Future-data leakage prevention

- Single choke-point query layer enforces the cutoff on every endpoint.
- Defensive post-filter re-checks cutoff after aggregation before responding.
- No bulk preloading: the browser receives only the permitted window.
- Automated tests assert zero future timestamps at replay time T (build-breaking).

## Execution assumptions

With 1-minute bars, intrabar sequence is unknown. Deterministic rules only — no randomness:

- **MARKET** fills at the current candle close (+ configured slippage).
- **LIMIT BUY** fills when `low ≤ limit` at `min(limit, open)`; LIMIT SELL symmetric.
- **STOP** triggers when touched; fills at trigger (or worse on gap-open).
- **SL/Target ambiguity:** if one candle touches both, default **CONSERVATIVE = worst case (SL first)** for both longs and shorts. Advanced modes: OPTIMISTIC, OPEN_FIRST, CLOSE_FIRST. This is a documented limitation of OHLCV resolution.

## Brokerage model

Configurable `BrokerProfile` rows (JSON config). Default profile ≈ typical discount broker intraday equity: flat/pct brokerage per order (whichever lower), STT on sell side, NSE transaction charges, SEBI ₹10/cr, stamp duty on buy, 18% GST on (brokerage + txn + SEBI). A **zero-charges mode** is available for pure strategy learning. All components are itemized per trade.

## Deployment

Reference low-cost architecture:

- Backend + static frontend: Railway / Render / Fly.io free-or-cheap tier (single container, `node dist/index.js`).
- PostgreSQL: Neon / Supabase / Railway managed Postgres (free tiers exist; document connection limits).
- Scheduled ingestion worker: platform cron hitting an admin ingest endpoint or GitHub Actions scheduled job (private repo, no data committed).
- Set `JWT_SECRET`, `DATABASE_URL`, `FRONTEND_URL`, provider credentials as environment secrets. Never commit `.env`.

Free-tier caveats: cold starts, connection limits, and egress caps — acceptable for personal/learning use; upgrade before sharing widely.

## Testing

```bash
cd backend
npx vitest run                    # unit tests
powershell -File scripts/smoke-test.ps1   # full E2E against running server
```

Covered: indicator look-ahead-bias (VWAP/EMA/SMA/RSI cumulative-consistency), SL/target ambiguity determinism, limit/stop fill rules, charges math incl. cap, aggregation correctness, future-data-leak API test, auth isolation, full-day E2E determinism (same scenario twice ⇒ identical P&L/fills).

## Known limitations

- 1-minute OHLCV resolution only (no ticks/depth/bid-ask yet).
- SL-vs-target intrabar ordering unknowable from OHLCV (documented ambiguity rule).
- Live paper-trading mode (Mode B) is architected but not wired in this MVP.
- Options/futures not implemented (schema has extension points).
- MVP uses Float columns for prices in some paths; switch to Decimal for institutional use.
- Synthetic seed data is for development only.

## Repository hygiene

`.env*` (except `.env.example`), raw datasets, and build outputs are git-ignored. No credentials are committed.
