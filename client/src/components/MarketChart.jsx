import { useEffect, useRef } from 'react';
import {
  createChart,
  ColorType,
  CandlestickSeries,
  BarSeries,
  LineSeries,
  AreaSeries,
  HistogramSeries,
  createSeriesMarkers,
} from 'lightweight-charts';
import {
  toLwcCandles,
  toLwcVolume,
} from '../utils/lwcData';
import { cssColor, useTheme } from '../utils/theme';
import './visuals.css';

const price = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (time) => new Date(typeof time === 'number' ? time * 1000 : typeof time === 'string' ? time : Date.UTC(time.year, time.month - 1, time.day))
  .toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function linePoints(candles) {
  return candles.map((c) => ({ time: c.time, value: c.close }));
}

export default function MarketChart({
  data = [],
  height = 300,
  chartType = 'candle',
  showVolume = true,
  chartKey = '',
  markIndex = -1,
  markLabel = 'Trade',
  compact = false,
}) {
  const containerRef = useRef(null);
  const chartRef = useRef(null);
  const mainRef = useRef(null);
  const volRef = useRef(null);
  const markersRef = useRef(null);
  const readoutRef = useRef(null);
  const drawnRef = useRef(null);
  const theme = useTheme();

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;

    const chart = createChart(el, {
      width: el.clientWidth || 400,
      height,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: cssColor('--text2') || '#495057',
        fontFamily: 'Inter, sans-serif',
        fontSize: compact ? 10 : 11,
        attributionLogo: false,
      },
      grid: {
        vertLines: { visible: false },
        horzLines: { color: cssColor('--border') || '#e2e5e8' },
      },
      rightPriceScale: {
        borderVisible: false,
      },
      timeScale: {
        borderVisible: false,
      },
      crosshair: {
        mode: 1,
        vertLine: { color: cssColor('--text3') || '#697077', labelBackgroundColor: '#34373d' },
        horzLine: { color: cssColor('--text3') || '#697077', labelBackgroundColor: '#34373d' },
      },
    });

    chartRef.current = chart;
    mainRef.current = null;
    volRef.current = null;
    markersRef.current = null;

    const ro = new ResizeObserver(() => {
      if (containerRef.current && chartRef.current) {
        chartRef.current.applyOptions({ width: containerRef.current.clientWidth });
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      mainRef.current = null;
      volRef.current = null;
      markersRef.current = null;
    };
    // A canvas cannot read CSS variables, so a theme change draws the chart again.
  }, [height, compact, theme]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return undefined;

    if (mainRef.current) {
      try {
        chart.removeSeries(mainRef.current);
      } catch {
        /* already removed */
      }
      mainRef.current = null;
    }
    if (volRef.current) {
      try {
        chart.removeSeries(volRef.current);
      } catch {
        /* already removed */
      }
      volRef.current = null;
    }
    if (markersRef.current) {
      markersRef.current.setMarkers([]);
      markersRef.current = null;
    }

    const candles = toLwcCandles(data);
    if (!candles.length) return undefined;

    const bottomMargin = showVolume ? 0.28 : 0.08;
    chart.priceScale('right').applyOptions({
      scaleMargins: { top: 0.1, bottom: bottomMargin },
    });

    let main;
    const UP = cssColor('--green') || '#15803d';
    const DOWN = cssColor('--red') || '#c81e1e';
    const LINE = cssColor('--blue') || '#2563eb';
    const line = linePoints(candles);

    const last = candles[candles.length - 1];
    const priceLineColor = cssColor(last.close >= last.open ? '--green-fill' : '--red-fill') || '#111';

    if (chartType === 'bar') {
      main = chart.addSeries(BarSeries, {
        priceLineColor,
        upColor: UP,
        downColor: DOWN,
      });
      main.setData(candles);
    } else if (chartType === 'line') {
      main = chart.addSeries(LineSeries, {
        color: LINE,
        lineWidth: 2,
      });
      main.setData(line);
    } else if (chartType === 'area') {
      main = chart.addSeries(AreaSeries, {
        lineColor: LINE,
        topColor: `${LINE}55`,
        bottomColor: `${LINE}05`,
        lineWidth: 2,
      });
      main.setData(line);
    } else {
      main = chart.addSeries(CandlestickSeries, {
        priceLineColor,
        upColor: UP,
        downColor: DOWN,
        borderUpColor: UP,
        borderDownColor: DOWN,
        wickUpColor: UP,
        wickDownColor: DOWN,
      });
      main.setData(candles);
    }

    mainRef.current = main;

    if (showVolume) {
      const vol = chart.addSeries(HistogramSeries, {
        priceFormat: { type: 'volume' },
        priceScaleId: 'volume',
        lastValueVisible: false,
        priceLineVisible: false,
      });
      chart.priceScale('volume').applyOptions({
        scaleMargins: { top: 0.82, bottom: 0 },
      });
      vol.setData(toLwcVolume(data));
      volRef.current = vol;
    }

    if (markIndex >= 0 && markIndex < candles.length) {
      const m = createSeriesMarkers(main, [
        {
          time: candles[markIndex].time,
          position: 'aboveBar',
          color: cssColor('--text') || '#111',
          shape: 'arrowDown',
          text: markLabel,
        },
      ]);
      markersRef.current = m;
    }

    chart.timeScale().fitContent();

    // The day under the pointer, or the last one. Written straight to the page: it changes on every move.
    const show = (c) => {
      if (!readoutRef.current || !c) return;
      const up = c.close >= c.open;
      readoutRef.current.innerHTML = `<b>${day(c.time)}</b><span>Open <b>${price.format(c.open)}</b></span><span>High <b>${price.format(c.high)}</b></span>`
        + `<span>Low <b>${price.format(c.low)}</b></span><span>Close <b class="${up ? 'positive' : 'negative'}">${price.format(c.close)}</b></span>`;
    };
    show(last);
    const onMove = (e) => show(e.logical == null ? last : candles[Math.max(0, Math.min(Math.round(e.logical), candles.length - 1))]);
    chart.subscribeCrosshairMove(onMove);

    // A new share or range is drawn from left to right. A theme change is not.
    if (drawnRef.current !== chartKey && window.matchMedia && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      containerRef.current.animate?.(
        [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }],
        { duration: 900, easing: 'cubic-bezier(.65,0,.35,1)' },
      );
    }
    drawnRef.current = chartKey;
    return () => chart.unsubscribeCrosshairMove(onMove);
    // height and compact recreate the chart above, so the series must be drawn again.
  }, [data, chartType, showVolume, chartKey, markIndex, markLabel, height, compact, theme]);

  const candles = toLwcCandles(data);

  if (!candles.length) {
    return (
      <div
        style={{
          height,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text3)',
          fontSize: '0.85rem',
        }}
      >
        No price history to chart
      </div>
    );
  }

  return (
    <div className="chart-wrap" style={{ height }}>
      <div className="chart-readout" ref={readoutRef} aria-hidden="true" />
      <div ref={containerRef} style={{ width: '100%', height }} />
    </div>
  );
}
