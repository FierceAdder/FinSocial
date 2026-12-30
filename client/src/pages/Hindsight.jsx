import { useState, useEffect, useCallback, useRef } from 'react';
import apiClient from '../api/client';
import useStore from '../store';
import {
  getHindsightHistoryCache,
  getHindsightTickersCache,
  isHindsightHistoryFresh,
  isHindsightTickersFresh,
  setCachedChartForTicker,
  setHindsightHistoryCache,
  setHindsightTickersCache,
} from '../utils/appCache';
import MarketChart from '../components/MarketChart';
import ChartRangeSelector from '../components/ChartRangeSelector';
import ChartTypeSelector from '../components/ChartTypeSelector';
import Term from '../components/Term';
import { DEFAULT_CHART_TYPE } from '../constants/chartTypes';
import { historyToChartData, sliceHistoryForRange } from '../utils/chartHistory';
import { price, rupees, signedPrice } from '../utils/money';
import useMarketDate, { formatMarketDate } from '../hooks/useMarketDate';

const JUMPS = [['3 months before', 91], ['6 months before', 182], ['1 year before', 365]];

const Hindsight = () => {
  const user = useStore((s) => s.user);
  const [selectedDate, setSelectedDate] = useState('');
  const [selectedTicker, setSelectedTicker] = useState('RELIANCE.NS');
  const [history, setHistory] = useState([]);
  const [fullHistory, setFullHistory] = useState([]); // shown only with the result, so the chart does not give it away
  const [tradeDate, setTradeDate] = useState(null);
  const [tradeSide, setTradeSide] = useState('BUY');
  const [tradeQty, setTradeQty] = useState(10);
  const [tradePrice, setTradePrice] = useState(null);
  const [currentPrice, setCurrentPrice] = useState(null);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [tickers, setTickers] = useState(
    isHindsightTickersFresh(user?.id) ? getHindsightTickersCache() : [],
  );
  const [chartRange, setChartRange] = useState('1y');
  const [chartType, setChartType] = useState(DEFAULT_CHART_TYPE);
  const [showVolume, setShowVolume] = useState(true);

  const marketDate = useMarketDate();
  const marketDay = marketDate && formatMarketDate(marketDate);
  // The date of the stock's last bar: earlier than the market date if it stopped trading.
  const [priceDate, setPriceDate] = useState(null);
  const priceDay = priceDate && formatMarketDate(priceDate);
  const scenario = useRef(0);
  const shiftDays = (days) => marketDate
    && new Date(Date.parse(marketDate) + days * 86400000).toISOString().slice(0, 10);

  // A new stock or date makes the old prices and result wrong, so they are cleared.
  const clearScenario = () => {
    scenario.current += 1; // a history request still in flight is now for the wrong choice
    setPriceDate(null);
    setHistory([]);
    setFullHistory([]);
    setTradeDate(null);
    setTradePrice(null);
    setCurrentPrice(null);
    setResult(null);
  };

  useEffect(() => {
    apiClient.get('/stocks').then((r) => {
      const list = r.data.map((s) => ({ ticker: s.ticker, display: s.displayTicker, currentPrice: s.price }));
      setTickers(list);
      setHindsightTickersCache(list, user?.id);
    }).catch(() => {});
  }, [user?.id]);

  const applyHistoryToState = useCallback((hist, price, tickerList) => {
    setFullHistory(hist);
    const filtered = hist.filter((d) => {
      const dateStr = new Date(d.date).toISOString().split('T')[0];
      return dateStr <= selectedDate;
    });
    setHistory(filtered.map((d) => ({
      ...d,
      dateStr: new Date(d.date).toLocaleDateString('en-IN', { month: 'short', day: 'numeric', year: 'numeric' }),
    })));
    const selectedEntry = hist.find((d) => {
      const dateStr = new Date(d.date).toISOString().split('T')[0];
      return dateStr === selectedDate;
    });
    setTradeDate(selectedEntry || filtered[filtered.length - 1]);
    setTradePrice(selectedEntry?.close || filtered[filtered.length - 1]?.close);
    const latest = tickerList.find((t) => t.ticker === selectedTicker);
    setCurrentPrice(latest?.currentPrice || price);
    setPriceDate(hist.at(-1)?.date.slice(0, 10) ?? null);
  }, [selectedDate, selectedTicker]);

  const loadHistory = async () => {
    const asked = scenario.current;
    setResult(null);
    setLoadError('');
    const cached = getHindsightHistoryCache(selectedTicker);
    const silent = cached?.history?.length && isHindsightHistoryFresh(selectedTicker, user?.id);
    if (silent) {
      applyHistoryToState(cached.history, cached.price, tickers);
      return;
    }
    setLoading(true);
    try {
      const r = await apiClient.get(`/stocks/${encodeURIComponent(selectedTicker)}`, {
        params: { range: '2y'},
      });
      const hist = r.data.history || [];
      setHindsightHistoryCache(selectedTicker, { history: hist, price: r.data.price });
      setCachedChartForTicker(selectedTicker, { base: hist });
      if (scenario.current === asked) applyHistoryToState(hist, r.data.price, tickers);
    } catch {
      setLoadError('We could not load past prices for this share. Try again.');
    } finally {
      setLoading(false);
    }
  };

  // On a phone the result opens below the form, so bring it into view.
  useEffect(() => {
    if (result) document.querySelector('.hind-result')?.scrollIntoView?.({ block: 'nearest' });
  }, [result]);

  const calculateResult = () => {
    if (!priceDate || !tradePrice || !currentPrice || !(tradeQty > 0)) return;
    const invested = tradePrice * tradeQty;
    if (invested === 0) return;
    const currentVal = currentPrice * tradeQty;
    const pnl = tradeSide === 'BUY' ? currentVal - invested : invested - currentVal;
    const pnlPct = ((pnl / invested) * 100).toFixed(2);
    const daysBetween = Math.max(1, Math.round((Date.parse(priceDate) - Date.parse(selectedDate)) / 86400000));

    // Annualising a short period turns small moves into absurd numbers, so only do it past a year.
    const annualized = daysBetween > 365
      ? ((Math.pow(Math.max(0, 1 + pnl / invested), 365 / daysBetween) - 1) * 100).toFixed(1)
      : null;

    setResult({
      invested: invested.toFixed(2),
      currentVal: currentVal.toFixed(2),
      pnl: pnl.toFixed(2),
      pnlPct,
      daysBetween,
      annualized,
    });
  };

  const pickedDay = selectedDate && formatMarketDate(selectedDate);
  const displayTicker = selectedTicker?.replace('.NS', '');
  const dayOf = (d) => new Date(d.date).toISOString().slice(0, 10);
  // Before the result the chart stops at the chosen day. The result uncovers what came next.
  const tradeAt = result ? fullHistory.findLastIndex((d) => dayOf(d) <= selectedDate) : -1;
  const rangedHistory = result
    ? fullHistory.slice(Math.max(0, tradeAt - 40))
    : sliceHistoryForRange(history, chartRange, selectedDate);
  const chartData = historyToChartData(rangedHistory, chartRange);
  const tradeMarkIdx = tradeDate ? rangedHistory.findLastIndex((d) => dayOf(d) <= selectedDate) : -1;
  const gain = result ? parseFloat(result.pnl) : 0;

  return (
    <div className="page fade-in">
      <div style={{ marginBottom: '16px' }}>
        <h1 className="page-title"><Term id="hindsight">Hindsight</Term></h1>
        <p style={{ color: 'var(--text2)', fontSize: '0.9rem', marginTop: '4px' }}>
          Pick a past date, pretend you traded then, and see how it would have turned out by the{' '}
          <Term id="market-date">market date</Term>{marketDay ? `, ${marketDay}` : ''}.
        </p>
      </div>

      <div className="hind">
        <div className="hind-side">
        <div className="card">
          <div className="card-title">Set up your what-if</div>
          <div className="form-group">
            <label className="form-label">Share</label>
            <select className="form-input" value={selectedTicker} onChange={(e) => { setSelectedTicker(e.target.value); clearScenario(); }}>
              {tickers.length > 0 ? tickers.map((t) => (
                <option key={t.ticker} value={t.ticker}>{t.display}: ₹{t.currentPrice?.toFixed(0)}</option>
              )) : (
                ['RELIANCE.NS', 'TCS.NS', 'HDFCBANK.NS', 'INFY.NS', 'SBIN.NS'].map((t) => (
                  <option key={t} value={t}>{t.replace('.NS', '')}</option>
                ))
              )}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Pick a past date</label>
            <input
              className="form-input"
              type="date"
              value={selectedDate}
              min={shiftDays(-730) || undefined}
              max={shiftDays(-1) || undefined}
              onChange={(e) => { setSelectedDate(e.target.value); clearScenario(); }}
            />
          </div>
          {marketDate && (
            <div className="hind-jumps">
              {JUMPS.map(([label, days]) => (
                <button
                  key={days} type="button" className="btn btn-outline btn-sm" aria-pressed={selectedDate === shiftDays(-days)}
                  onClick={() => { setSelectedDate(shiftDays(-days)); clearScenario(); }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <button
            className="btn btn-primary"
            style={{ width: '100%', marginTop: '4px' }}
            onClick={loadHistory}
            disabled={!marketDate || !selectedDate || selectedDate >= marketDate || !selectedTicker || loading}
          >
            {loading ? 'Loading past prices...' : 'Show past prices'}
          </button>
          {loadError && <p className="form-error" role="alert">{loadError}</p>}
        </div>

        {tradeDate && (
          <div className="card">
            <div className="card-title">Make a pretend trade</div>
            <div style={{ marginBottom: '12px', padding: '12px', background: 'var(--blue-bg)', borderRadius: 'var(--radius)', fontSize: '0.85rem' }}>
              <div><strong>Price on {pickedDay}:</strong> <span className="mono">{price(tradePrice ?? 0)}</span></div>
              {result && <div><strong>Price on {priceDay}:</strong> <span className="mono">{price(currentPrice ?? 0)}</span></div>}
            </div>
            <p style={{ fontSize: '0.82rem', color: 'var(--text2)', marginBottom: '8px' }}>
              BUY: you gain if the price went up after that day. SELL: you gain if it went down.
            </p>
            <div className="trade-tabs" style={{ marginBottom: '12px' }}>
              <button
                type="button"
                className={`trade-tab ${tradeSide === 'BUY' ? 'active' : ''}`}
                data-side="BUY"
                onClick={() => setTradeSide('BUY')}
              >
                BUY
              </button>
              <button
                type="button"
                className={`trade-tab ${tradeSide === 'SELL' ? 'active' : ''}`}
                data-side="SELL"
                onClick={() => setTradeSide('SELL')}
              >
                SELL
              </button>
            </div>
            <div className="form-group">
              <label className="form-label">How many shares</label>
              <input className="form-input" type="number" min="1" value={tradeQty} onChange={(e) => setTradeQty(parseInt(e.target.value))} />
            </div>
            <div className="trade-total">
              <span>Money put in</span>
              <strong className="mono">{price((tradePrice * tradeQty) || 0)}</strong>
            </div>
            <button className="btn btn-primary" style={{ width: '100%', marginTop: '12px' }} onClick={calculateResult}>
              See how it did
            </button>
          </div>
        )}
        </div>

        <div className="hind-main">
        {result && (
          <section className="hind-result" aria-labelledby="hind-result-title">
            <h2 id="hind-result-title">Your result</h2>
            <p className={`hind-figure ${gain >= 0 ? 'is-up' : 'is-down'}`}>{signedPrice(gain)}</p>
            <p>
              {gain >= 0 ? '+' : ''}{result.pnlPct}% <Term id="pnl">P&L</Term> over {result.daysBetween} days
              {result.annualized !== null && `, or ${parseFloat(result.annualized) >= 0 ? '+' : ''}${result.annualized}% as a yearly rate`}.
            </p>
            <dl className="hind-bars">
              {[[`Put in on ${pickedDay}`, result.invested], [`Worth on ${priceDay}`, result.currentVal]].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    <i aria-hidden="true" style={{ width: `calc((100% - 110px) * ${value / Math.max(result.invested, result.currentVal)})` }} />
                    <strong>{rupees(Number(value))}</strong>
                  </dd>
                </div>
              ))}
            </dl>
            <p>
            {parseFloat(result.pnlPct) > 20 ? 'A very big gain on this trade.' :
             parseFloat(result.pnlPct) > 10 ? 'A good gain on this trade.' :
             parseFloat(result.pnlPct) > 0 ? 'A small gain.' :
             parseFloat(result.pnlPct) === 0 ? 'No gain and no loss.' :
             parseFloat(result.pnlPct) > -10 ? 'A small loss. Picking the right time is hard.' :
             'A big loss. This one would have hurt.'}
            </p>
          </section>
        )}
      {chartData.length > 0 && (
        <div className="card">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '8px' }}>
            <div className="card-title" style={{ margin: 0 }}>{result ? `${displayTicker}, and what came next` : `${displayTicker}, up to ${pickedDay}`}</div>
            {!result && <ChartRangeSelector value={chartRange} onChange={setChartRange} />}
          </div>
          <ChartTypeSelector
            value={chartType}
            onChange={setChartType}
            showVolume={showVolume}
            onVolumeToggle={setShowVolume}
            className="chart-range-bar"
          />
          <p style={{ fontSize: '0.78rem', color: 'var(--text2)', margin: '8px 0' }}>
            <Term id="candlestick">Candles</Term> show how prices moved. Vol means <Term id="volume">volume</Term>.
          </p>
          <div style={{ height: 380 }}>
            <MarketChart
              data={chartData}
              height={380}
              chartType={chartType}
              showVolume={showVolume}
              chartKey={`${chartRange}-${chartType}-${chartData.length}`}
              markIndex={tradeMarkIdx}
              markLabel="Trade day"
            />
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text2)', textAlign: 'center', marginTop: '8px' }}>
            The marker shows the day of your pretend trade
          </div>
        </div>
      )}
          {chartData.length === 0 && (
            <div className="hind-empty">
              <p>What if you had bought back then?</p>
              <span>Pick a share and a past date. The chart stops on that day, you choose to buy or sell, and then the rest is uncovered.</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default Hindsight;
