import { useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useReplayStore, type Speed } from '../store/replayStore';
import Chart from '../components/Chart';
import OrderPanel from '../components/OrderPanel';
import BottomPanel from '../components/BottomPanel';

const SPEEDS: Speed[] = [0.25, 0.5, 1, 2, 5, 10, 25, 50];

const fmtIST = (iso: string) =>
  new Date(new Date(iso).getTime() + 5.5 * 3600_000).toISOString().slice(11, 19);

export default function Terminal() {
  const nav = useNavigate();
  const {
    state, candles, positions, speed, playing,
    indicatorData,
    setSpeed, togglePlay, advance, reset, refresh,
  } = useReplayStore();

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName?.match(/INPUT|SELECT|TEXTAREA/)) return;
      if (e.key === 'b' || e.key === 'B') document.getElementById('btn-buy')?.click();
      else if (e.key === 's' || e.key === 'S') document.getElementById('btn-sell')?.click();
      else if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
      else if (e.key === 'ArrowRight') advance(1);
      else if (e.key === 'Escape') nav('/days');
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [advance, togglePlay, nav]);

  const openPos = positions.find(p => !p.isClosed) ?? null;

  const vwap = useMemo(() => indicatorData.VWAP ?? [], [indicatorData]);
  const ema9 = useMemo(() => indicatorData.EMA9 ?? [], [indicatorData]);
  const ema20 = useMemo(() => indicatorData.EMA20 ?? [], [indicatorData]);



  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', background: '#0b0e11' }}>
      {/* TOP BAR */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 14, padding: '6px 14px',
        borderBottom: '1px solid #1c2127', flexWrap: 'wrap',
      }}>
        <b style={{ fontSize: 15 }}>{state?.instrument}</b>
        <span style={{ color: '#787b86', fontSize: 12 }}>
          {state ? new Date(state.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : ''}
        </span>
        <span style={{
          fontVariantNumeric: 'tabular-nums', fontSize: 18, fontWeight: 700,
          background: '#131722', padding: '2px 12px', borderRadius: 4, border: '1px solid #2a2e39',
        }}>
          {state ? fmtIST(state.replayDatetime) : '--:--:--'} IST
        </span>
        {state?.isCompleted && (
          <span style={{ background: '#2962ff', color: '#fff', padding: '2px 10px', borderRadius: 4, fontSize: 11, fontWeight: 700 }}>
            DAY COMPLETE
          </span>
        )}
        <div style={{ display: 'flex', gap: 4 }}>
          {SPEEDS.map(s => (
            <button key={s} onClick={() => setSpeed(s)}
              style={{
                padding: '3px 8px', fontSize: 11, cursor: 'pointer',
                background: speed === s ? '#2962ff' : '#1c2127',
                color: speed === s ? '#fff' : '#9aa0aa',
                border: '1px solid #2a2e39', borderRadius: 3,
              }}>
              {s}x
            </button>
          ))}
        </div>
        <button onClick={togglePlay} style={ctlBtn}>
          {playing ? '⏸ PAUSE' : '▶ PLAY'}
        </button>
        <button onClick={() => advance(1)} style={ctlBtn}>NEXT ▸</button>
        <button onClick={() => advance(5)} style={ctlBtn}>+5</button>
        <button onClick={() => advance(15)} style={ctlBtn}>+15m</button>
        <button onClick={() => advance(30)} style={ctlBtn}>+30m</button>
        <button onClick={() => reset()} style={ctlBtn}>RESET</button>

        <div style={{ marginLeft: 'auto', display: 'flex', gap: 16, alignItems: 'center' }}>
          <span style={{ fontSize: 12, color: '#787b86' }}>Capital <b style={{ color: '#d1d4dc' }}>₹{Math.round(state?.capital ?? 0).toLocaleString('en-IN')}</b></span>
          <span style={{ fontSize: 12, color: '#787b86' }}>
            Net P&L{' '}
            <b style={{ color: (state ? state.capital - state.startCapital : 0) >= 0 ? '#26a69a' : '#ef5350' }}>
              ₹{(state ? state.capital - state.startCapital : 0).toFixed(2)}
            </b>
          </span>
        </div>
      </div>

      {/* MAIN AREA */}
      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        {/* CHART + BOTTOM */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <div style={{ flex: 1, minHeight: 0 }}>
            <Chart
              candles={candles}
              slPrice={openPos?.slPrice ?? null}
              targetPrice={openPos?.targetPrice ?? null}
              entryPrice={openPos?.avgEntryPrice ?? null}
              positionSide={openPos?.side ?? null}
              vwap={vwap}
              ema9={ema9}
              ema20={ema20}
            />
          </div>
          <div style={{ height: 220, borderTop: '1px solid #1c2127' }}>
            <BottomPanel />
          </div>
        </div>

        {/* ORDER PANEL */}
        <div style={{ width: 260, borderLeft: '1px solid #1c2127', overflowY: 'auto' }}>
          <OrderPanel />
        </div>
      </div>
    </div>
  );
}

const ctlBtn: React.CSSProperties = {
  padding: '4px 10px', fontSize: 11, cursor: 'pointer',
  background: '#1c2127', color: '#d1d4dc',
  border: '1px solid #2a2e39', borderRadius: 3,
};