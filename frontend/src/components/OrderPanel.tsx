import { useState } from 'react';
import { useReplayStore } from '../store/replayStore';

export default function OrderPanel() {
  const { state, placeOrder } = useReplayStore();
  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [type, setType] = useState<'MARKET' | 'LIMIT' | 'STOP' | 'STOP_LIMIT'>('MARKET');
  const [qty, setQty] = useState(25);
  const [price, setPrice] = useState('');
  const [stop, setStop] = useState('');
  const [sl, setSl] = useState('');
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const ltp = state?.ltp ?? null;

  async function submit(s: 'BUY' | 'SELL') {
    if (!state || busy) return;
    setBusy(true);
    setMsg('');
    try {
      await placeOrder({
        side: s,
        type,
        quantity: qty,
        price: price ? Number(price) : undefined,
        stopPrice: stop ? Number(stop) : undefined,
        slPrice: sl ? Number(sl) : undefined,
        targetPrice: target ? Number(target) : undefined,
      });
      setMsg(`Order placed (${s})`);
    } catch (e) {
      setMsg((e as any).response?.data?.error ?? 'Order failed');
    } finally {
      setBusy(false);
    }
  }

  const inputStyle: React.CSSProperties = {
    width: '100%',
    background: '#1c2127',
    border: '1px solid #2a2e39',
    color: '#d1d4dc',
    padding: '6px 8px',
    borderRadius: 4,
    fontSize: 13,
  };

  return (
    <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', gap: 6 }}>
        <button
          onClick={() => setSide('BUY')}
          style={{
            flex: 1, padding: 8, fontWeight: 700, cursor: 'pointer',
            background: side === 'BUY' ? '#26a69a' : '#1c2127',
            color: side === 'BUY' ? '#fff' : '#9aa0aa',
            border: 'none', borderRadius: 4,
          }}
        >
          BUY (B)
        </button>
        <button
          onClick={() => setSide('SELL')}
          style={{
            flex: 1, padding: 8, fontWeight: 700, cursor: 'pointer',
            background: side === 'SELL' ? '#ef5350' : '#1c2127',
            color: side === 'SELL' ? '#fff' : '#9aa0aa',
            border: 'none', borderRadius: 4,
          }}
        >
          SELL (S)
        </button>
      </div>

      <label style={{ fontSize: 11, color: '#787b86' }}>Quantity</label>
      <input type="number" value={qty} min={1} onChange={e => setQty(Number(e.target.value))} style={inputStyle} />

      <label style={{ fontSize: 11, color: '#787b86' }}>Order Type</label>
      <select value={type} onChange={e => setType(e.target.value as typeof type)} style={inputStyle}>
        <option value="MARKET">MARKET</option>
        <option value="LIMIT">LIMIT</option>
        <option value="STOP">STOP (SL-M)</option>
        <option value="STOP_LIMIT">STOP-LIMIT</option>
      </select>

      {type !== 'MARKET' && (
        <>
          {type !== 'STOP' && (
            <>
              <label style={{ fontSize: 11, color: '#787b86' }}>Limit Price</label>
              <input type="number" value={price} onChange={e => setPrice(e.target.value)} style={inputStyle} />
            </>
          )}
          {(type === 'STOP' || type === 'STOP_LIMIT') && (
            <>
              <label style={{ fontSize: 11, color: '#787b86' }}>Trigger Price</label>
              <input type="number" value={stop} onChange={e => setStop(e.target.value)} style={inputStyle} />
            </>
          )}
        </>
      )}

      <label style={{ fontSize: 11, color: '#787b86' }}>Stop Loss (optional)</label>
      <input type="number" value={sl} placeholder={ltp ? (ltp * 0.997).toFixed(2) : ''} onChange={e => setSl(e.target.value)} style={inputStyle} />

      <label style={{ fontSize: 11, color: '#787b86' }}>Target (optional)</label>
      <input type="number" value={target} placeholder={ltp ? (ltp * 1.006).toFixed(2) : ''} onChange={e => setTarget(e.target.value)} style={inputStyle} />

      <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
        <button
          disabled={busy || !!state?.isCompleted}
          onClick={() => submit('BUY')}
          style={{
            flex: 1, padding: 10, fontWeight: 700, cursor: 'pointer',
            background: '#26a69a', color: '#fff', border: 'none', borderRadius: 4,
            opacity: busy ? 0.6 : 1,
          }}
        >
          BUY
        </button>
        <button
          disabled={busy || !!state?.isCompleted}
          onClick={() => submit('SELL')}
          style={{
            flex: 1, padding: 10, fontWeight: 700, cursor: 'pointer',
            background: '#ef5350', color: '#fff', border: 'none', borderRadius: 4,
            opacity: busy ? 0.6 : 1,
          }}
        >
          SELL
        </button>
      </div>

      {msg && <div style={{ fontSize: 12, color: '#f5a623' }}>{msg}</div>}

      <div style={{ marginTop: 10, padding: 8, background: '#131722', borderRadius: 4, fontSize: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span style={{ color: '#787b86' }}>LTP</span>
          <b>{ltp ? ltp.toFixed(2) : '—'}</b>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span style={{ color: '#787b86' }}>Capital</span>
          <b>₹{Math.round(state?.capital ?? 0).toLocaleString('en-IN')}</b>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span style={{ color: '#787b86' }}>Unrealized P&L</span>
          <b style={{ color: (state?.unrealizedPnl ?? 0) >= 0 ? '#26a69a' : '#ef5350' }}>
            ₹{(state?.unrealizedPnl ?? 0).toFixed(2)}
          </b>
        </div>
      </div>

      <div style={{ fontSize: 10, color: '#565b66', lineHeight: 1.5, marginTop: 6 }}>
        Execution model: deterministic 1-minute OHLCV simulation. If SL &amp; Target fall inside the same candle,
        CONSERVATIVE rule applies (SL assumed first — worst case).
      </div>
    </div>
  );
}