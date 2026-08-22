import { useState } from 'react';
import { useReplayStore } from '../store/replayStore';
import { api, type ScannerRow } from '../services/api';

type Tab = 'positions' | 'orders' | 'trades' | 'journal' | 'scanner';

const fmtIST = (iso: string) =>
  new Date(new Date(iso).getTime() + 5.5 * 3600_000).toISOString().slice(11, 16);

export default function BottomPanel() {
  const { positions, trades, replayId } = useReplayStore();
  const [tab, setTab] = useState<Tab>('positions');
  const [journal, setJournal] = useState<{ id: string; action: string; tags: string[]; notes: string | null }[]>([]);
  const [jAction, setJAction] = useState<'BUY' | 'SELL' | 'WAIT'>('WAIT');
  const [jNotes, setJNotes] = useState('');
  const [jTags, setJTags] = useState<string[]>([]);
  const [scanner, setScanner] = useState<ScannerRow[]>([]);
  const [scannedAt, setScannedAt] = useState<string | null>(null);

  const TAGS = ['FOMO', 'REVENGE', 'EARLY_ENTRY', 'LATE_ENTRY', 'OVERTRADING', 'GOOD_SETUP', 'BAD_SETUP', 'RULE_BREAK'];

  async function openTab(t: Tab) {
    setTab(t);
    if (t === 'journal' && replayId) {
      const r = await api.get(`/replay/${replayId}/journal`).then(x => x.data);
      setJournal(r);
    }
    if (t === 'scanner' && replayId) await refreshScanner();
  }

  async function refreshScanner() {
    if (!replayId) return;
    try {
      const r = await api.get(`/replay/${replayId}/scanner`).then(x => x.data);
      setScanner(r.rows);
      setScannedAt(r.scannedAt);
    } catch {
      setScanner([]);
    }
  }

  async function saveJournal() {
    if (!replayId) return;
    await api.post(`/replay/${replayId}/journal`, {
      action: jAction,
      notes: jNotes || undefined,
      tags: jTags,
    });
    setJNotes('');
    setJTags([]);
    await openTab('journal');
  }

  const th: React.CSSProperties = { textAlign: 'left', padding: '4px 10px', color: '#787b86', fontSize: 11, borderBottom: '1px solid #2a2e39' };
  const td: React.CSSProperties = { padding: '4px 10px', fontSize: 12, borderBottom: '1px solid #1c2127' };
  const pnlColor = (n: number) => (n >= 0 ? '#26a69a' : '#ef5350');

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', background: '#131722' }}>
      <div style={{ display: 'flex', borderBottom: '1px solid #2a2e39' }}>
        {(['positions', 'orders', 'trades', 'journal', 'scanner'] as Tab[]).map(t => (
          <button
            key={t}
            onClick={() => openTab(t)}
            style={{
              padding: '6px 14px', background: tab === t ? '#1c2127' : 'transparent',
              color: tab === t ? '#d1d4dc' : '#787b86', border: 'none',
              borderBottom: tab === t ? '2px solid #2962ff' : '2px solid transparent',
              cursor: 'pointer', textTransform: 'uppercase', fontSize: 11, fontWeight: 600,
            }}
          >
            {t}
          </button>
        ))}
      </div>

      <div style={{ flex: 1, overflowY: 'auto' }}>
        {tab === 'positions' && (
          positions.length === 0 ? <Empty text="No positions" /> : (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={th}>Side</th><th style={th}>Qty</th><th style={th}>Entry</th><th style={th}>LTP</th><th style={th}>SL</th><th style={th}>Target</th><th style={th}>Unreal. P&L</th></tr></thead>
              <tbody>
                {positions.filter(p => !p.isClosed).map(p => (
                  <tr key={p.id}>
                    <td style={{ ...td, color: p.side === 'LONG' ? '#26a69a' : '#ef5350', fontWeight: 700 }}>{p.side}</td>
                    <td style={td}>{p.quantity}</td>
                    <td style={td}>{p.avgEntryPrice.toFixed(2)}</td>
                    <td style={td}>{p.currentPrice.toFixed(2)}</td>
                    <td style={td}>{p.slPrice ?? '—'}</td>
                    <td style={td}>{p.targetPrice ?? '—'}</td>
                    <td style={{ ...td, color: pnlColor(p.unrealizedPnl) }}>{p.unrealizedPnl.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}

        {tab === 'trades' && (
          trades.length === 0 ? <Empty text="No closed trades yet" /> : (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={th}>Exit</th><th style={th}>Side</th><th style={th}>Qty</th><th style={th}>Entry</th><th style={th}>Exit</th><th style={th}>Gross</th><th style={th}>Charges</th><th style={th}>Net P&L</th></tr></thead>
              <tbody>
                {trades.map(t => (
                  <tr key={t.id}>
                    <td style={td}>{t.exitTime ? fmtIST(t.exitTime) : '—'}</td>
                    <td style={{ ...td, color: t.side === 'BUY' ? '#26a69a' : '#ef5350' }}>{t.side}</td>
                    <td style={td}>{t.quantity}</td>
                    <td style={td}>{t.entryPrice.toFixed(2)}</td>
                    <td style={td}>{t.exitPrice?.toFixed(2) ?? '—'}</td>
                    <td style={{ ...td, color: pnlColor(t.pnl) }}>{t.pnl.toFixed(2)}</td>
                    <td style={td}>{t.charges.toFixed(2)}</td>
                    <td style={{ ...td, color: pnlColor(t.netPnl), fontWeight: 700 }}>{t.netPnl.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}

        {tab === 'scanner' && (
          <div style={{ padding: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
              <button onClick={refreshScanner} style={{ background: '#2962ff', color: '#fff', border: 'none', borderRadius: 4, padding: '5px 14px', cursor: 'pointer', fontSize: 12, fontWeight: 600 }}>
                REFRESH SCAN
              </button>
              <span style={{ color: '#787b86', fontSize: 11 }}>
                {scannedAt ? `Market state as of ${fmtIST(scannedAt)} IST — only data ≤ replay time is used` : 'Click refresh to scan verified instruments at the current replay time'}
              </span>
            </div>
            {scanner.length === 0 ? (
              <Empty text="No scanned rows yet" />
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    {['Symbol', 'LTP', 'Chg%', 'Vol', 'RelVol', 'VWAP', 'Dist VWAP%', 'EMA9>20', 'RSI', 'ORB', 'Flags'].map(h => (
                      <th key={h} style={th}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {scanner.map(r => (
                    <tr key={r.symbol}>
                      <td style={{ ...td, fontWeight: 700 }}>{r.symbol}</td>
                      <td style={td}>{r.ltp.toFixed(2)}</td>
                      <td style={{ ...td, color: (r.changePct ?? 0) >= 0 ? '#26a69a' : '#ef5350' }}>
                        {r.changePct !== null ? r.changePct.toFixed(2) + '%' : '—'}
                      </td>
                      <td style={td}>{r.volume.toLocaleString('en-IN')}</td>
                      <td style={{ ...td, color: (r.relVolume ?? 0) >= 2 ? '#f5a623' : '#d1d4dc' }}>{r.relVolume ?? '—'}</td>
                      <td style={td}>{r.vwap ?? '—'}</td>
                      <td style={{ ...td, color: (r.distFromVwapPct ?? 0) >= 0 ? '#26a69a' : '#ef5350' }}>{r.distFromVwapPct ?? '—'}</td>
                      <td style={{ ...td, color: r.ema9AboveEma20 === null ? '#565b66' : r.ema9AboveEma20 ? '#26a69a' : '#ef5350' }}>
                        {r.ema9AboveEma20 === null ? '—' : r.ema9AboveEma20 ? 'BULL' : 'BEAR'}
                      </td>
                      <td style={{ ...td }}>{r.rsi14 ?? '—'}</td>
                      <td style={{ ...td, color: r.orbBreakout === 'UP' ? '#26a69a' : r.orbBreakout === 'DOWN' ? '#ef5350' : '#565b66' }}>
                        {r.orbBreakout ?? '—'}
                      </td>
                      <td style={td}>
                        {[
                          r.newDayHigh && 'NEW HIGH',
                          r.newDayLow && 'NEW LOW',
                          r.volumeSurge && 'VOL SURGE',
                        ].filter(Boolean).join(' · ') || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {tab === 'journal' && (
          <div style={{ padding: 10 }}>
            <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
              <select value={jAction} onChange={e => setJAction(e.target.value as typeof jAction)} style={{ background: '#1c2127', color: '#d1d4dc', border: '1px solid #2a2e39', borderRadius: 4, padding: '4px 8px' }}>
                <option value="WAIT">WAIT / NO TRADE</option>
                <option value="BUY">BUY</option>
                <option value="SELL">SELL</option>
              </select>
              {TAGS.map(t => (
                <button
                  key={t}
                  onClick={() => setJTags(prev => prev.includes(t) ? prev.filter(x => x !== t) : [...prev, t])}
                  style={{
                    fontSize: 10, padding: '3px 8px', borderRadius: 12, cursor: 'pointer',
                    background: jTags.includes(t) ? '#2962ff' : '#1c2127',
                    color: jTags.includes(t) ? '#fff' : '#787b86',
                    border: '1px solid #2a2e39',
                  }}
                >
                  {t}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                value={jNotes}
                onChange={e => setJNotes(e.target.value)}
                placeholder="Why this decision? (optional)"
                style={{ flex: 1, background: '#1c2127', border: '1px solid #2a2e39', color: '#d1d4dc', padding: '6px 8px', borderRadius: 4, fontSize: 13 }}
              />
              <button onClick={saveJournal} style={{ background: '#2962ff', color: '#fff', border: 'none', borderRadius: 4, padding: '6px 16px', cursor: 'pointer', fontWeight: 600 }}>
                LOG
              </button>
            </div>
            {journal.length > 0 && (
              <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 10 }}>
                <thead><tr><th style={th}>Action</th><th style={th}>Tags</th><th style={th}>Notes</th></tr></thead>
                <tbody>
                  {journal.map(j => (
                    <tr key={j.id}>
                      <td style={{ ...td, fontWeight: 700, color: j.action === 'WAIT' ? '#f5a623' : '#d1d4dc' }}>{j.action}</td>
                      <td style={td}>{j.tags.join(', ') || '—'}</td>
                      <td style={td}>{j.notes ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <div style={{ padding: 20, color: '#565b66', fontSize: 12, textAlign: 'center' }}>{text}</div>;
}