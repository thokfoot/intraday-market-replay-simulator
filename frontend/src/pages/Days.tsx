import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, setToken } from '../services/api';
import { useReplayStore } from '../store/replayStore';

interface DayInfo {
  date: string;
  instrument: string;
  status: string;
  qualityScore: number;
  candles: number;
  replayable: boolean;
}

interface InstrumentDto {
  id: string;
  symbol: string;
  name: string;
}

export default function Days() {
  const nav = useNavigate();
  const { setReplayId } = useReplayStore();
  const [instruments, setInstruments] = useState<InstrumentDto[]>([]);
  const [selected, setSelected] = useState<string>('');
  const [days, setDays] = useState<DayInfo[]>([]);
  const [capital, setCapital] = useState(100000);
  const [speed, setSpeed] = useState(1);
  const [busy, setBusy] = useState('');
  const [me, setMe] = useState('');

  useEffect(() => {
    api.get('/instruments').then(r => {
      setInstruments(r.data);
      if (r.data.length > 0) setSelected(r.data[0].id);
    }).catch(() => nav('/login'));
    api.get('/auth/me').then(r => setMe(r.data.email)).catch(() => {});
  }, [nav]);

  useEffect(() => {
    if (!selected) return;
    api.get(`/trading-days?instrumentId=${selected}`).then(r => setDays(r.data));
  }, [selected]);

  async function startReplay(day: DayInfo) {
    if (!day.replayable || !selected) return;
    setBusy(day.date);
    try {
      // find session id via status endpoint flow: create needs sessionId.
      // The trading-days list doesn't expose sessionId; fetch it via dedicated endpoint:
      const r = await api.post('/replay/create-by-date', {
        instrumentId: selected,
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

  return (
    <div style={{ minHeight: '100vh', background: '#0b0e11', padding: '24px clamp(16px, 5vw, 64px)' }}>
      <header style={{ display: 'flex', alignItems: 'center', marginBottom: 24, gap: 16, flexWrap: 'wrap' }}>
        <h1 style={{ margin: 0, fontSize: 20 }}>Choose a verified trading day</h1>
        <span style={{ marginLeft: 'auto', color: '#787b86', fontSize: 13 }}>{me}</span>
        <button onClick={logout} style={btn}>Logout</button>
      </header>

      <div style={{ display: 'flex', gap: 14, marginBottom: 22, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <Field label="Instrument">
          <select value={selected} onChange={e => setSelected(e.target.value)} style={sel}>
            {instruments.map(i => <option key={i.id} value={i.id}>{i.symbol} — {i.name}</option>)}
          </select>
        </Field>
        <Field label="Starting Capital (₹)">
          <input type="number" value={capital} min={1000} step={1000}
            onChange={e => setCapital(Number(e.target.value))} style={sel} />
        </Field>
        <Field label="Replay Speed">
          <select value={speed} onChange={e => setSpeed(Number(e.target.value))} style={sel}>
            {[0.25, 0.5, 1, 2, 5, 10, 25, 50].map(s => <option key={s} value={s}>{s}x</option>)}
          </select>
        </Field>
      </div>

      {days.length === 0 ? (
        <p style={{ color: '#787b86' }}>No verified days available for this instrument yet.</p>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 12 }}>
          {days.map(d => (
            <div key={d.date + d.instrument} style={{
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

      <p style={{ color: '#565b66', fontSize: 11, marginTop: 32, maxWidth: 720, lineHeight: 1.6 }}>
        Only sessions verified 100% complete by the data-quality engine are replayable. During replay you will only
        ever see market data up to the current simulated time — future candles are withheld server-side. This is an
        educational paper-trading simulator; simulated execution differs from live market execution.
      </p>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: '#787b86' }}>
      {label}
      {children}
    </label>
  );
}

const sel: React.CSSProperties = {
  background: '#1c2127', border: '1px solid #2a2e39', color: '#d1d4dc',
  padding: '8px 10px', borderRadius: 4, fontSize: 14, minWidth: 180,
};

const btn: React.CSSProperties = {
  padding: '8px 16px', background: '#2962ff', color: '#fff',
  border: 'none', borderRadius: 4, fontWeight: 600, cursor: 'pointer', fontSize: 13,
};