import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bell, Star } from 'lucide-react';
import apiClient from '../api/client';
import useStore from '../store';
import {
  resolveCachedChart,
  getStockDetailCache,
  getStocksListCache,
  isStockDetailFresh,
  isStocksListFresh,
  isWatchlistFresh,
  setCachedChartForTicker,
  setStockDetailCache,
  setStocksListCache,
} from '../utils/appCache';
import MarketChart from '../components/MarketChart';
import TradeModal from '../components/TradeModal';
import PriceAlertModal from '../components/PriceAlertModal';
import PageState from '../components/PageState';
import SignalSummary from '../components/SignalSummary';
import CallConsensus from '../components/CallConsensus';
import Term from '../components/Term';
import Sparkline from '../components/Sparkline';
import { price, rupees, signedPrice } from '../utils/money';
import ChartRangeSelector from '../components/ChartRangeSelector';
import ChartTypeSelector from '../components/ChartTypeSelector';
import { DEFAULT_CHART_TYPE } from '../constants/chartTypes';
import { historyToChartData } from '../utils/chartHistory';

const Stocks = () => {
  const user = useStore((s) => s.user);
  const [searchParams, setSearchParams] = useSearchParams();
  const ticker = searchParams.get('ticker');
  const listCache = getStocksListCache();
  const [filter, setFilter] = useState('all');
  const [watchlist, setWatchlist] = useState(
    isWatchlistFresh(user?.id) ? listCache.watchlist : [],
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [stocksData, setStocksData] = useState(
    isStocksListFresh(user?.id) ? listCache.list : [],
  );
  const [loading, setLoading] = useState(!isStocksListFresh(user?.id));
  const [selectedStock, setSelectedStock] = useState(null);
  const [listFailed, setListFailed] = useState(false);
  const [detailFailed, setDetailFailed] = useState(false);
  const [sentimentFailed, setSentimentFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [showTradeModal, setShowTradeModal] = useState(false);
  const [showPriceAlertModal, setShowPriceAlertModal] = useState(false);
  const [stockAlerts, setStockAlerts] = useState([]);
  const [sentiment, setSentiment] = useState(null);
  const [tradeToast, setTradeToast] = useState('');
  const [chartRange, setChartRange] = useState('2y');
  const [chartLoading, setChartLoading] = useState(false);
  const [chartType, setChartType] = useState(DEFAULT_CHART_TYPE);
  const [showVolume, setShowVolume] = useState(true);

  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  useEffect(() => {
    const handleResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);
  const chartHeight = windowWidth < 600 ? 240 : 400;

  useEffect(() => {
    const silentList = isStocksListFresh(user?.id);
    const silentWl = isWatchlistFresh(user?.id);
    if (!silentList) setLoading(true);

    apiClient.get('/stocks').then((r) => {
      const list = Array.isArray(r.data) ? r.data : [];
      setStocksData(list);
      setStocksListCache({ list, userId: user?.id });
    }).catch(() => setListFailed(true)).finally(() => setLoading(false));

    apiClient.get('/watchlist').then((r) => {
      const wl = r.data.map((s) => s.ticker);
      setWatchlist(wl);
      setStocksListCache({ watchlist: wl, userId: user?.id });
    }).catch(() => {
      if (!silentWl) {
        const saved = localStorage.getItem('finsocial_watchlist');
        if (saved) setWatchlist(JSON.parse(saved));
      }
    });
  }, [user?.id, attempt]);

  const detailFetchRef = useRef(null);
  // The ticker on screen: an answer for any other one arrived too late to show.
  const tickerRef = useRef(ticker);

  useEffect(() => {
    tickerRef.current = ticker;
    if (!ticker) {
      setSelectedStock(null);
      return;
    }
    const cached = getStockDetailCache(ticker);
    const chartCached = resolveCachedChart(ticker);
    if (cached?.detail) {
      const detail = chartCached?.base?.length
        ? { ...cached.detail, history: chartCached.base }
        : cached.detail;
      setSelectedStock(detail);
      setChartLoading(false);
    }
    setSentiment(cached?.sentiment ?? null);
    setSentimentFailed(false);
    setDetailFailed(false);
    const silent = Boolean(cached?.detail) && isStockDetailFresh(ticker, user?.id);
    if (!silent) setChartLoading(true);
    if (detailFetchRef.current === ticker) return;
    detailFetchRef.current = ticker;

    apiClient
      .get(`/stocks/${encodeURIComponent(ticker)}`, { params: { range: chartRange } })
      .then((r) => {
        setCachedChartForTicker(ticker, { base: r.data.history || [] });
        setStockDetailCache(ticker, { detail: r.data, sentiment: cached?.sentiment });
        if (tickerRef.current === ticker) setSelectedStock(r.data);
      })
      .catch(() => { if (tickerRef.current === ticker) setDetailFailed(true); })
      .finally(() => {
        if (detailFetchRef.current === ticker) detailFetchRef.current = null;
        if (tickerRef.current === ticker) setChartLoading(false);
      });

    apiClient.get(`/stocks/${encodeURIComponent(ticker)}/sentiment`).then((r) => {
      const prev = getStockDetailCache(ticker);
      setStockDetailCache(ticker, { detail: prev?.detail, sentiment: r.data });
      if (tickerRef.current === ticker) setSentiment(r.data);
    }).catch(() => { if (tickerRef.current === ticker) setSentimentFailed(true); });
  }, [ticker, user?.id, attempt]);

  useEffect(() => {
    if (!selectedStock?.id) {
      setStockAlerts([]);
      return;
    }
    apiClient
      .get('/alerts', { params: { stockId: selectedStock.id, activeOnly: 'true' } })
      .then((r) => setStockAlerts(r.data))
      .catch(() => setStockAlerts([]));
  }, [selectedStock?.id]);

  // Re-fetch from server when switching to long ranges (5y/10y need more bars than cached 2y)
  useEffect(() => {
    if (!ticker) return;
    if (chartRange === '5y' || chartRange === '10y') {
      setChartLoading(true);
      apiClient
        .get(`/stocks/${encodeURIComponent(ticker)}`, { params: { range: chartRange } })
        .then((r) => {
          setCachedChartForTicker(ticker, { base: r.data.history || [] });
          if (tickerRef.current === ticker) setSelectedStock(r.data);
        })
        .catch(() => {})
        .finally(() => { if (tickerRef.current === ticker) setChartLoading(false); });
    }
  }, [ticker, chartRange]);

  const toggleWatchlist = async (t, stockId, e) => {
    e.stopPropagation();
    const inWl = watchlist.includes(t);
    if (inWl) {
      setWatchlist((prev) => prev.filter((x) => x !== t));
      await apiClient.delete(`/watchlist/${stockId}`).catch(() => {});
    } else {
      setWatchlist((prev) => [...prev, t]);
      await apiClient.post('/watchlist', { stockId }).catch(() => {});
    }
  };

  const handleSentimentVote = async (vote) => {
    try {
      const r = await apiClient.post(`/stocks/${encodeURIComponent(ticker)}/sentiment`, { vote });
      if (tickerRef.current === ticker) setSentiment((prev) => ({ ...prev, ...r.data }));
    } catch {
      /* ignore vote failure */
    }
  };

  const showToast = (msg) => {
    setTradeToast(msg);
    setTimeout(() => setTradeToast(''), 3000);
  };

  const retry = () => {
    setListFailed(false);
    setLoading(!stocksData.length);
    setAttempt((n) => n + 1);
  };

  if (ticker && selectedStock?.ticker !== ticker) {
    return (
      <div className="page stock-detail-view fade-in">
        <button className="stock-back" onClick={() => setSearchParams({})}>← Back to Stocks</button>
        <PageState error={detailFailed && 'We could not load this stock.'} onRetry={retry}>
          Loading stock…
        </PageState>
      </div>
    );
  }

  if (ticker) {
    const s = selectedStock;
    const pl = s.change >= 0;

    const chartData = historyToChartData(s.history || [], chartRange);

    return (
      <div className="page stock-detail-view fade-in">
        {tradeToast && <div className="trade-toast">{tradeToast}</div>}
        {showTradeModal && (
          <TradeModal
            stock={s}
            onClose={() => setShowTradeModal(false)}
          />
        )}
        {showPriceAlertModal && (
          <PriceAlertModal
            stock={s}
            onClose={() => setShowPriceAlertModal(false)}
            onCreated={(alert) => {
              setStockAlerts((prev) => [alert, ...prev]);
              showToast(`✓ Price alert set for ${s.displayTicker}`);
            }}
          />
        )}

        <button className="stock-back" onClick={() => setSearchParams({})}>← Back to Stocks</button>
        <div className="stock-cols">
        <div className="card stock-main">
          <div className="stock-info-bar">
            <div>
              <h2>{s.displayTicker}</h2>
              <div style={{ fontSize: '.82rem', color: 'var(--text2)' }}>{s.name} · {s.sector}</div>
            </div>
            <div style={{ textAlign: 'right', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <div>
                <div className={`price mono ${pl ? 'positive' : 'negative'}`}>{price(s.price)}</div>
                <div className={`mono ${pl ? 'positive' : 'negative'}`} style={{ fontSize: '.9rem' }}>
                  {signedPrice(s.change ?? 0)} ({pl ? '+' : ''}{s.changePct?.toFixed(2)}%)
                </div>
              </div>
              <button
                type="button"
                className={`btn btn-sm ${stockAlerts.length ? 'btn-primary' : ''}`}
                title={stockAlerts.length ? `${stockAlerts.length} active alert(s)` : 'Set price alert'}
                onClick={() => setShowPriceAlertModal(true)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <Bell size={16} />
                {stockAlerts.length > 0 ? stockAlerts.length : 'Alert'}
              </button>
              <button className="btn btn-primary" onClick={() => setShowTradeModal(true)}>Trade</button>
            </div>
          </div>

          {s.high52 > s.low52 && (
            <div className="range">
              <div className="range-track" aria-hidden="true">
                <span /><i style={{ left: `${Math.min(Math.max((s.price - s.low52) / (s.high52 - s.low52), 0), 1) * 100}%` }} />
              </div>
              <div className="range-ends">
                <span><Term id="52-week">52-week</Term> low <strong>{rupees(s.low52)}</strong></span>
                <span>52-week high <strong>{rupees(s.high52)}</strong></span>
              </div>
            </div>
          )}
          <p className="stock-facts">
            {s.volume && <span><Term id="volume">Volume</Term>: <strong>{(s.volume / 1000000).toFixed(1)} million</strong></span>}
            {s.pe && <span><Term id="pe">P/E</Term>: <strong>{s.pe.toFixed(1)}</strong></span>}
          </p>

          <p style={{ fontSize: '0.8rem', color: 'var(--text2)', margin: '8px 0' }}>
            <Term id="candlestick">Candles</Term> show how prices moved. Prices are from the <Term id="market-date">market date</Term>, not today.
          </p>

          <ChartRangeSelector value={chartRange} onChange={setChartRange} className="chart-range-bar" />
          <ChartTypeSelector
            value={chartType}
            onChange={setChartType}
            showVolume={showVolume}
            onVolumeToggle={setShowVolume}
            className="chart-range-bar"
          />
          <div className="stock-chart-panel" style={{ height: chartHeight }}>
            {chartLoading ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--text3)' }}>
                Updating chart...
              </div>
            ) : chartData.length > 0 ? (
              <MarketChart
                data={chartData}
                height={chartHeight}
                chartType={chartType}
                showVolume={showVolume}
                chartKey={`${chartRange}-${chartData.length}-${chartType}`}
              />
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--text3)', textAlign: 'center', padding: '0 12px' }}>
                No price history for this stock yet.
              </div>
            )}
          </div>
        </div>

        <div className="stock-side">
        <div className="card">
          <h3 className="card-title">Signal</h3>
          <SignalSummary signal={s.latestSignal} />
          {s.latestSignal?.source === 'model' && (
            <p style={{ fontSize: '0.8rem', color: 'var(--text2)', margin: '8px 0' }}>
              The model&apos;s <Term id="expected-swing">expected swing</Term> is the size of move above. The % after the direction guess is its <Term id="confidence">confidence</Term>.
            </p>
          )}
          {s.latestSignal?.source === 'model' && s.latestSignal.rsi != null && (
            <div style={{ display: 'flex', gap: '16px', marginTop: '8px', fontSize: '0.78rem', color: 'var(--text3)' }}>
              <span><Term id="rsi">RSI</Term>: <strong>{s.latestSignal.rsi.toFixed(1)}</strong></span>
              <span><Term id="macd">MACD</Term>: <strong>{s.latestSignal.macd?.toFixed(3)}</strong></span>
            </div>
          )}
        </div>

        <CallConsensus key={s.id} stock={s} />

        <div className="card">
          <div className="card-title">Community votes (<Term id="sentiment">sentiment</Term>)</div>
          {!sentiment && (
            <PageState error={sentimentFailed && 'Community votes are not available right now.'} onRetry={retry}>
              Loading votes…
            </PageState>
          )}
          {sentiment && (
            <>
              {sentiment.total > 0 ? (
                <div className="sentiment-meter">
                  <div className="sentiment-bar">
                    <div className="sentiment-fill bullish" style={{ width: `${sentiment.bullish}%` }} />
                    <div className="sentiment-fill neutral" style={{ width: `${sentiment.neutral}%` }} />
                    <div className="sentiment-fill bearish" style={{ width: `${sentiment.bearish}%` }} />
                  </div>
                  <div className="sentiment-labels">
                    <span className="sentiment-label positive">Bullish {sentiment.bullish}%</span>
                    <span className="sentiment-label" style={{ color: 'var(--text3)' }}>Neutral {sentiment.neutral}%</span>
                    <span className="sentiment-label negative">Bearish {sentiment.bearish}%</span>
                  </div>
                </div>
              ) : (
                <p style={{ fontSize: '.85rem', color: 'var(--text2)' }}>No votes yet</p>
              )}
              <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
                {['bullish', 'neutral', 'bearish'].map((v) => (
                  <button
                    key={v}
                    className={`btn btn-sm ${sentiment.userVote === v ? 'btn-primary' : ''}`}
                    aria-pressed={sentiment.userVote === v}
                    onClick={() => handleSentimentVote(v)}
                    style={{ flex: 1 }}
                  >
                    {v[0].toUpperCase() + v.slice(1)}
                  </button>
                ))}
              </div>
              {sentiment.total > 0 && (
                <div style={{ fontSize: '0.75rem', color: 'var(--text3)', marginTop: '8px' }}>
                  From {sentiment.total} {sentiment.total === 1 ? 'vote' : 'votes'}
                </div>
              )}
            </>
          )}
        </div>
        </div>
        </div>
      </div>
    );
  }

  let filteredStocks = stocksData.filter((s) =>
    (s.name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
    (s.displayTicker || s.ticker || '').toLowerCase().includes(searchQuery.toLowerCase())
  );
  if (filter === 'watchlist') {
    filteredStocks = filteredStocks.filter((s) => watchlist.includes(s.ticker));
  }

  return (
    <div className="page fade-in">
      <h1 className="page-title">Stocks</h1>
      <div style={{ display: 'flex', gap: '8px', marginBottom: '16px', alignItems: 'center', flexWrap: 'wrap' }}>
        <input
          className="stocks-search"
          placeholder={`Search ${stocksData.length} stocks...`}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          style={{ flex: 1, marginBottom: 0 }}
        />
        <div className="forum-tabs">
          <button className={`forum-tab ${filter === 'all' ? 'active' : ''}`} onClick={() => setFilter('all')}>All</button>
          <button className={`forum-tab ${filter === 'watchlist' ? 'active' : ''}`} onClick={() => setFilter('watchlist')}>Watchlist</button>
        </div>
      </div>

      <div className="card">
        <p style={{ fontSize: '0.8rem', color: 'var(--text2)', margin: '8px 0' }}>
          These shares are listed on the <Term id="nse">NSE</Term>. The <Term id="expected-swing">expected swing</Term> is a computer estimate: about 6 times in 10, the share stays within it over 5 trading days. Prices are from the <Term id="market-date">market date</Term>, not today.
        </p>
        <div className="table-wrap">
          {filteredStocks.length === 0 ? (
            <PageState error={listFailed && !stocksData.length && 'We could not load stocks.'} onRetry={retry}>
              {loading ? 'Loading stocks…'
                : stocksData.length === 0 ? 'No stocks are listed yet.'
                : searchQuery ? 'No stocks match your search.'
                : 'Your watchlist is empty. Tap a star to add a stock.'}
            </PageState>
          ) : (
            <table className="data-table stocks-table">
              <thead>
                <tr>
                  <th></th><th>Share</th><th>Company</th><th>Last month</th><th>Price</th><th>Change</th><th>Sector</th><th>Expected swing</th>
                </tr>
              </thead>
              <tbody>
                {filteredStocks.map((s) => {
                  const isW = watchlist.includes(s.ticker);
                  const pl = s.changePct >= 0;
                  return (
                    <tr key={s.ticker} onClick={() => setSearchParams({ ticker: s.ticker })}>
                      <td onClick={(e) => e.stopPropagation()}>
                        <button className={`watchlist-star ${isW ? 'active' : ''}`} onClick={(e) => toggleWatchlist(s.ticker, s.id, e)}>
                          <Star size={18} fill={isW ? 'currentColor' : 'none'} aria-hidden="true" />
                        </button>
                      </td>
                      <td className="mono" style={{ fontWeight: 700 }}>{s.displayTicker || s.ticker}</td>
                      <td>{s.name}</td>
                      <td><Sparkline values={s.spark} /></td>
                      <td className="mono">{price(s.price)}</td>
                      <td className={`mono ${pl ? 'positive' : 'negative'}`}>
                        {pl ? '+' : ''}{s.changePct?.toFixed(2)}%
                      </td>
                      <td><span className="badge badge-gray">{s.sector || 'Unknown'}</span></td>
                      <td className="signal-cell"><SignalSummary signal={s.latestSignal} compact /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};

export default Stocks;
