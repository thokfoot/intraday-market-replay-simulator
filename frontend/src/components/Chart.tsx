import { useEffect, useRef, useState } from 'react';
import {
  createChart,
  type IChartApi,
  type ISeriesApi,
  type CandlestickData,
  type HistogramData,
  type LineData,
  ColorType,
  CrosshairMode,
} from 'lightweight-charts';
import type { Candle } from '../services/api';

interface Props {
  candles: Candle[];
  slPrice: number | null;
  targetPrice: number | null;
  entryPrice: number | null;
  positionSide: 'LONG' | 'SHORT' | null;
  vwap: { timestamp: string; value: number }[];
  ema9: { timestamp: string; value: number }[];
  ema20: { timestamp: string; value: number }[];
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

import type { Time } from 'lightweight-charts';

function toChartTime(iso: string): Time {
  // lightweight-charts UTCTimestamp — feed IST-shifted epoch so session renders in "market time"
  return Math.floor((new Date(iso).getTime() + IST_OFFSET_MS) / 1000) as Time;
}

export default function Chart({ candles, slPrice, targetPrice, entryPrice, positionSide, vwap, ema9, ema20 }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeries = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volSeries = useRef<ISeriesApi<'Histogram'> | null>(null);
  const vwapSeries = useRef<ISeriesApi<'Line'> | null>(null);
  const ema9Series = useRef<ISeriesApi<'Line'> | null>(null);
  const ema20Series = useRef<ISeriesApi<'Line'> | null>(null);
  const priceLines = useRef<unknown[]>([]);
  const [ohlc, setOhlc] = useState<Candle | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: '#0b0e11' },
        textColor: '#9aa0aa',
      },
      grid: {
        vertLines: { color: '#1c2127' },
        horzLines: { color: '#1c2127' },
      },
      crosshair: { mode: CrosshairMode.Normal },
      timeScale: { timeVisible: true, secondsVisible: false, borderColor: '#2a2e39' },
      rightPriceScale: { borderColor: '#2a2e39' },
      autoSize: true,
    });
    chartRef.current = chart;

    candleSeries.current = chart.addCandlestickSeries({
      upColor: '#26a69a',
      downColor: '#ef5350',
      wickUpColor: '#26a69a',
      wickDownColor: '#ef5350',
      borderVisible: false,
    });
    volSeries.current = chart.addHistogramSeries({
      priceFormat: { type: 'volume' },
      priceScaleId: 'vol',
      color: '#3a4a5a',
    });
    chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });

    vwapSeries.current = chart.addLineSeries({ color: '#f5a623', lineWidth: 2, title: 'VWAP' });
    ema9Series.current = chart.addLineSeries({ color: '#4db6ac', lineWidth: 1, title: 'EMA9' });
    ema20Series.current = chart.addLineSeries({ color: '#9575cd', lineWidth: 1, title: 'EMA20' });

    return () => chart.remove();
  }, []);

  useEffect(() => {
    if (!candleSeries.current || !volSeries.current) return;
    const cd: CandlestickData[] = candles.map(c => ({
      time: toChartTime(c.timestamp),
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));
    const vd: HistogramData[] = candles.map(c => ({
      time: toChartTime(c.timestamp),
      value: c.volume,
      color: c.close >= c.open ? 'rgba(38,166,154,0.45)' : 'rgba(239,83,80,0.45)',
    }));
    candleSeries.current.setData(cd);
    volSeries.current.setData(vd);
    if (cd.length > 0) setOhlc(candles[candles.length - 1]);
  }, [candles]);

  useEffect(() => {
    const map = (pts: { timestamp: string; value: number }[]): LineData[] =>
      pts.map(p => ({ time: toChartTime(p.timestamp), value: p.value }));
    vwapSeries.current?.setData(map(vwap));
    ema9Series.current?.setData(map(ema9));
    ema20Series.current?.setData(map(ema20));
  }, [vwap, ema9, ema20]);

  useEffect(() => {
    const s = candleSeries.current;
    if (!s) return;
    priceLines.current.forEach(l => s.removePriceLine(l as never));
    priceLines.current = [];
    const add = (price: number, color: string, title: string) =>
      priceLines.current.push(
        s.createPriceLine({ price, color, lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title })
      );
    if (entryPrice) add(entryPrice, '#2962ff', 'ENTRY');
    if (slPrice) add(slPrice, '#ef5350', 'SL');
    if (targetPrice) add(targetPrice, '#26a69a', 'TARGET');
  }, [entryPrice, slPrice, targetPrice]);

  const openPos = positionSide !== null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div
        style={{
          padding: '4px 12px',
          fontSize: 13,
          color: '#9aa0aa',
          display: 'flex',
          gap: 16,
          alignItems: 'center',
          borderBottom: '1px solid #1c2127',
        }}
      >
        {ohlc && (
          <>
            <span>O <b style={{ color: '#d1d4dc' }}>{ohlc.open.toFixed(2)}</b></span>
            <span>H <b style={{ color: '#26a69a' }}>{ohlc.high.toFixed(2)}</b></span>
            <span>L <b style={{ color: '#ef5350' }}>{ohlc.low.toFixed(2)}</b></span>
            <span>C <b style={{ color: '#d1d4dc' }}>{ohlc.close.toFixed(2)}</b></span>
            <span>Vol <b style={{ color: '#d1d4dc' }}>{ohlc.volume.toLocaleString('en-IN')}</b></span>
          </>
        )}
        {openPos && (
          <span style={{ marginLeft: 'auto', color: positionSide === 'LONG' ? '#26a69a' : '#ef5350' }}>
            {positionSide} @ {entryPrice?.toFixed(2)}
          </span>
        )}
      </div>
      <div ref={containerRef} style={{ flex: 1, minHeight: 0 }} />
    </div>
  );
}