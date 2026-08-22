import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, setToken, type MarketInfo, type InstrumentDto } from '../services/api';
import { useReplayStore } from '../store/replayStore';

interface DayInfo {
  date: string;
  instrument: string;
  status: string;
  qualityScore: number;
  candles: number;
  replayable: boolean;
}

type TypeFilter = 'ALL' | 'INDEX' | 'STOCK' | 'ETF';

export default function Days() {
  const nav = useNavigate();
  const { setReplayId } = useReplayStore();
  const [markets, setMarkets] = useState<MarketInfo[]>([]);
  const [market, setMarket] = useState<'INDIA' | 'USA'>('INDIA');
  const [instruments, setInstruments] = useState<InstrumentDto[]>([]);
  const [selected, setSelected] = useState<InstrumentDto | null>(null);
  const [days, setDays] = useState<DayInfo[]>([]);
  const [capital, setCapital] = useState(100000);
  const [speed, setSpeed] = useState(1);
  const [busy, setBusy] = useState('');
  const [me, setMe] = useState('');
  const [query, setQuery] = useState('');
  const [showSuggest, setShowSuggest] = useState(false);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('ALL');
  const searchRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.get('/markets').then(r => setMarkets(r.data)).catch(() => nav('/login'));
    api.get('/auth/me').then(r => setMe(r.data.email)).catch(() => {});
  }, [nav]);

  // Load default instruments for market (indices first)
  useEffect(() => {
    setSelected(null);
    setDays([]);
    api.get(`/instruments?market=${market}&type=INDEX`).then(r => {
      if (r.data.length > 0) pick(r.data[0]);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [market]);

  useEffect(() => {
    if (!selected) return;
    api.get(`/trading-days?instrumentId=${selected.id}`).then(r => setDays(r.data));
  }, [selected]);

  // Debounced autocomplete
  useEffect(() => {
    if (query.trim().length < 1) { setInstruments([]); return; }
    const t = setTimeout(() => {
      api.get(`/instruments/search?q=${encodeURIComponent(query)}&market=${market}&type=${typeFilter}&limit=12`)
        .then(r => { setInstruments(r.data); setShowSuggest(true); });
    }, 200);
    return () => clearTimeout(t);
  }, [query, market, typeFilter]);

  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) setShowSuggest(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  function pick(inst: InstrumentDto) {
    setSelected(inst);
    setQuery('');
    setShowSuggest(false);
  }

  async function startReplay(day: DayInfo) {
    if (!day.replayable || !selected) return;
    setBusy(day.date);
    try {
      const r = await api.post('/replay/create-by-date', {
        instrumentId: selected.id,
        date: day.date.slice(0, 10),
        startCapital: capital,
        speed,
      });
      setReplayId(r.data.replayId);
      nav('/terminal');
    } catch (e) {
      alert((e as any).response?.data?.error ?? 'Failed to create replay');
    } finally {
      setBusy('');
    }
  }

  function logout() {
    setToken(null);
    nav('/login');
  }

  const activeMarket = markets.find(m => m.market === market);

  return (
    <div style={{ minHeight: '100vh', background: '#0b0e11', padding: '24px clamp(16px, 5vw, 64px)' }}>
      <header style={{ display: 'flex', alignItems: 'center', marginBottom: 18, gap: 16, flexWrap: 'wrap' }}>
        <h1 style={{ margin: 0, fontSize: 20 }}>Choose a verified trading day</h1>
        <span style={{ marginLeft: 'auto', color: '#787b86', fontSize: 13 }}>{me}</span>
        <button onClick={logout} style={btn}>Logout</button>
      </header>

      {/* MARKET SELECTOR */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {markets.map(m => (
          <button key={m.market} onClick={() => setMarket(m.market)} style={{
            padding: '10px 22px', borderRadius: 6, cursor: 'pointer', fontSize: 15, fontWeight: 700,
            background: market === m.market ? '#2962ff' : '#131722',
            color: market === m.market ? '#fff' : '#9aa0aa',
            border: `1px solid ${market === m.market ? '#2962ff' : '#2a2e39'}`,
          }}>
            {m.flag} {m.label}
          </button>
        ))}
        {activeMarket && !activeMarket.providerConfigured && (
          <span style={{
            alignSelf: 'center', background: '#3a2a00', color: '#f5a623',
            padding: '6px 12px', borderRadius: 4, fontSize: 12, fontWeight: 600,
          }}>
            ⚠ {activeMarket.note}
          </span>
        )}
      </div>

      {/* SEARCH + FILTERS */}
      <div style={{ display: 'flex', gap: 14, marginBottom: 22, flexWrap: 'wrap', alignItems: 'flex-end' }} ref={searchRef}>
        <div style={{ position: 'relative', flex: '1 1 320px', maxWidth: 480 }}>
          <label style={{ display: 'block', fontSize: 11, color: '#787b86', marginBottom: 4 }}>
            Instrument search (symbol or company)
          </label>
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            onFocus={() => instruments.length > 0 && setShowSuggest(true)}
            placeholder={market === 'INDIA' ? 'RELIANCE, TCS, NIFTY…' : 'NVDA, AAPL, SPY…'}
            style={{ ...sel, width: '100%' }}
          />
          {showSuggest && instruments.length > 0 && (
            <div style={{
              position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 30,
              background: '#131722', border: '1px solid #2a2e39', borderRadius: 6,
              maxHeight: 300, overflowY: 'auto', marginTop: 4,
            }}>
              {instruments.map(i => (
                <div key={i.id} onClick={() => pick(i)} style={{
                  padding: '9px 12px', cursor: 'pointer', borderBottom: '1px solid #1c2127',
                  display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center',
                }}
                  onMouseEnter={e => (e.currentTarget.style.background = '#1c2127')}
                  onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                >
                  <div>
                    <b style={{ fontSize: 13 }}>{i.symbol}</b>
                    <span style={{ color: '#787b86', fontSize: 12, marginLeft: 8 }}>{i.name}</span>
                  </div>
                  <div style={{ fontSize: 11, color: '#565b66', whiteSpace: 'nowrap' }}>
                    {i.exchange} · {i.instrumentType} · {(i.verifiedDays ?? 0) > 0 ? `🟢 ${i.verifiedDays}d` : '⚪ no data'}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          {(['ALL', 'INDEX', 'STOCK', 'ETF'] as TypeFilter[]).map(t => (
            <button key={t} onClick={() => setTypeFilter(t)} style={{
              padding: '7px 14px', fontSize: 12, cursor: 'pointer',
              background: typeFilter === t ? '#2962ff' : '#131722',
              color: typeFilter === t ? '#fff' : '#9aa0aa',
              border: '1px solid #2a2e39', borderRadius: 4,
            }}>
              {t}
            </button>
          ))}
        </div>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: '#787b86' }}>
          Starting Capital ({activeMarket?.currency === 'USD' ? '$' : '₹'})
          <input type="number" value={capital} min={1000} step={1000}
            onChange={e => setCapital(Number(e.target.value))} style={sel} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: '#787b86' }}>
          Replay Speed
          <select value={speed} onChange={e => setSpeed(Number(e.target.value))} style={sel}>
            {[0.25, 0.5, 1, 2, 5, 10, 25, 50].map(s => <option key={s} value={s}>{s}x</option>)}
          </select>
        </label>
      </div>

      {/* SELECTED INSTRUMENT + DAYS */}
      {selected && (
        <>
          <div style={{ marginBottom: 14, display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
            <b style={{ fontSize: 17 }}>{selected.symbol}</b>
            <span style={{ color: '#787b86', fontSize: 13 }}>{selected.name}</span>
            <span style={{ color: '#565b66', fontSize: 12 }}>
              {selected.exchange} · {selected.currency ?? ''} · {selected.instrumentType}
            </span>
          </div>

          {days.length === 0 ? (
            <p style={{ color: '#787b86' }}>NO VERIFIED DATA — no 100%-complete sessions available for this instrument.</p>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 12 }}>
              {days.map(d => (
                <div key={d.date} style={{
                  background: '#131722', border: `1px solid ${d.replayable ? '#26a69a55' : '#ef535055'}`,
                  borderRadius: 8, padding: 16,
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <b>{new Date(d.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</b>
                    <span>{d.replayable ? '🟢' : '🔴'}</span>
                  </div>
                  <div style={{ color: '#787b86', fontSize: 12, margin: '8px 0' }}>
                    Status: <b style={{ color: d.replayable ? '#26a69a' : '#ef5350' }}>{d.status}</b><br />
                    Quality: {d.qualityScore}% · Candles: {d.candles}
                  </div>
                  <button disabled={!d.replayable || busy === d.date} onClick={() => startReplay(d)} style={{
                    ...btn, width: '100%',
                    background: d.replayable ? '#2962ff' : '#1c2127',
                    color: d.replayable ? '#fff' : '#565b66',
                    cursor: d.replayable ? 'pointer' : 'not-allowed',
                  }}>
                    {busy === d.date ? 'Starting…' : d.replayable ? 'Start Replay' : 'Not Replayable'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <p style={{ color: '#565b66', fontSize: 11, marginTop: 32, maxWidth: 760, lineHeight: 1.6 }}>
        Only sessions verified 100% complete by the data-quality engine are replayable — one instrument's incomplete
        data never blocks another instrument. During replay you will only ever see market data up to the current
        simulated time; future candles are withheld server-side. India dev environments use clearly-marked synthetic
        data; US markets require a configured data provider and show NO VERIFIED DATA until then. This is an
        educational paper-trading simulator; simulated execution differs from live market execution.
      </p>
    </div>
  );
}

const sel: React.CSSProperties = {
  background: '#1c2127', border: '1px solid #2a2e39', color: '#d1d4dc',
  padding: '8px 10px', borderRadius: 4, fontSize: 14, minWidth: 160,
};

const btn: React.CSSProperties = {
  padding: '8px 16px', background: '#2962ff', color: '#fff',
  border: 'none', borderRadius: 4, fontWeight: 600, cursor: 'pointer', fontSize: 13,
};