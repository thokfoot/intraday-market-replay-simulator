import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, setToken } from '../services/api';

export default function Login() {
  const nav = useNavigate();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      if (mode === 'register') {
        await api.post('/auth/register', { email, password, name: name || undefined });
      }
      const r = await api.post('/auth/login', { email, password });
      setToken(r.data.token);
      nav('/days');
    } catch (e2) {
      setErr((e2 as any).response?.data?.error ?? 'Authentication failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{
      minHeight: '100vh', background: '#0b0e11', display: 'flex',
      alignItems: 'center', justifyContent: 'center', padding: 16,
    }}>
      <form onSubmit={submit} style={{
        width: '100%', maxWidth: 380, background: '#131722',
        border: '1px solid #2a2e39', borderRadius: 10, padding: 28,
      }}>
        <h1 style={{ margin: '0 0 4px', fontSize: 20 }}>Market Replay</h1>
        <p style={{ margin: '0 0 20px', color: '#787b86', fontSize: 13 }}>
          Intraday replay &amp; paper-trading simulator
        </p>

        {mode === 'register' && (
          <>
            <Label>Name</Label>
            <input value={name} onChange={e => setName(e.target.value)} style={inp} placeholder="Your name" />
          </>
        )}
        <Label>Email</Label>
        <input type="email" required value={email} onChange={e => setEmail(e.target.value)} style={inp} placeholder="you@example.com" />
        <Label>Password {mode === 'register' && <span style={{ color: '#565b66' }}>(min 8 chars)</span>}</Label>
        <input type="password" required minLength={8} value={password} onChange={e => setPassword(e.target.value)} style={inp} placeholder="••••••••" />

        {err && <p style={{ color: '#ef5350', fontSize: 12 }}>{err}</p>}

        <button disabled={busy} style={{
          ...btn, width: '100%', marginTop: 14, opacity: busy ? 0.6 : 1,
        }}>
          {busy ? 'Please wait…' : mode === 'login' ? 'Sign In' : 'Create Account'}
        </button>

        <button type="button" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setErr(''); }}
          style={{ ...btn, width: '100%', marginTop: 8, background: '#1c2127', color: '#9aa0aa' }}>
          {mode === 'login' ? 'Need an account? Register' : 'Have an account? Sign in'}
        </button>
      </form>
    </div>
  );
}

const Label = ({ children }: { children: React.ReactNode }) => (
  <div style={{ fontSize: 11, color: '#787b86', margin: '10px 0 4px' }}>{children}</div>
);

const inp: React.CSSProperties = {
  width: '100%', boxSizing: 'border-box',
  background: '#1c2127', border: '1px solid #2a2e39', color: '#d1d4dc',
  padding: '9px 10px', borderRadius: 4, fontSize: 14,
};

const btn: React.CSSProperties = {
  padding: '10px 16px', background: '#2962ff', color: '#fff',
  border: 'none', borderRadius: 4, fontWeight: 600, cursor: 'pointer', fontSize: 14,
};