import { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import apiClient from '../api/client';
import useStore from '../store';
import {
  getPortfolioCache,
  isPortfolioFresh,
  isTradeHistoryFresh,
  setPortfolioCache,
} from '../utils/appCache';
import HoldingTickerMenu from '../components/HoldingTickerMenu';
import PageState from '../components/PageState';
import Term from '../components/Term';
import { APP_BASE } from '../constants/routes';
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer, Legend } from 'recharts';

const SECTOR_COLORS = ['#2563eb', '#16a34a', '#dc2626', '#f59e0b', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16'];

const Portfolio = () => {
  const navigate = useNavigate();
  const user = useStore((state) => state.user);
  const askFinBot = useStore((state) => state.askFinBot);
  const portCache = getPortfolioCache();
  const [holdings, setHoldings] = useState(
    isPortfolioFresh(user?.id) ? (portCache.data?.holdings || []) : [],
  );
  const [loadFailed, setLoadFailed] = useState(false);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [portfolioData, setPortfolioData] = useState(
    isPortfolioFresh(user?.id) ? portCache.data : null,
  );
  const [optimizeResult, setOptimizeResult] = useState(null);
  const [optimizeMeta, setOptimizeMeta] = useState(null);
  const [optimizing, setOptimizing] = useState(false);
  const [optimizeError, setOptimizeError] = useState('');
  const [tradeHistory, setTradeHistory] = useState(
    isTradeHistoryFresh(user?.id) ? portCache.tradeHistory : null,
  );
  const [showHistory, setShowHistory] = useState(false);

  useEffect(() => {
    apiClient.get('/portfolio').then((res) => {
      setPortfolioData(res.data);
      setHoldings(res.data.holdings || []);
      setPortfolioCache({ data: res.data, userId: user?.id });
    }).catch(() => setLoadFailed(true));

    if (!isTradeHistoryFresh(user?.id)) {
      apiClient.get('/trades/history').then((r) => {
        setTradeHistory(r.data);
        setPortfolioCache({ tradeHistory: r.data, userId: user?.id });
      }).catch(() => setHistoryFailed(true));
    }
  }, [user?.id, attempt]);

  const retry = () => {
    setLoadFailed(false);
    setHistoryFailed(false);
    setAttempt((n) => n + 1);
  };

  const handleViewCharts = useCallback((ticker) => {
    navigate(`${APP_BASE}/stocks?ticker=${encodeURIComponent(ticker)}`);
  }, [navigate]);

  const handleAiOverview = useCallback((h) => {
    const name = h.name || h.displayTicker || h.ticker;
    const pnlSign = h.pnl >= 0 ? '+' : '';
    const hasPrice = h.ltp != null;
    const prompt = [
      `Give a concise overview of ${name} (${h.ticker}) for an Indian equity investor.`,
      `I hold ${h.qty} shares at avg cost ₹${h.avg?.toFixed(2)}, ${hasPrice ? `last close ₹${h.ltp.toFixed(2)}` : 'no price yet'}, sector ${h.sector || 'Unknown'}.`,
      hasPrice ? `Current P&L: ${pnlSign}₹${h.pnl.toFixed(2)} (${pnlSign}${h.pnlPct.toFixed(2)}%).` : '',
      'Cover business context, recent price action, key risks, and whether the holding size seems reasonable.',
    ].join(' ');
    askFinBot(prompt);
  }, [askFinBot]);

  const handleTradeHistoryToggle = () => {
    if (showHistory) {
      setShowHistory(false);
      return;
    }
    setShowHistory(true);
    window.setTimeout(() => {
      document.getElementById('portfolioTradeHistory')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const handleOptimize = async () => {
    setOptimizing(true);
    setOptimizeError('');
    setOptimizeMeta(null);
    setOptimizeResult(null);
    try {
      const r = await apiClient.post('/portfolio/optimize');
      if (r.data.error) {
        setOptimizeError(r.data.error);
        return;
      }
      setOptimizeMeta({ optimization: r.data.optimization });
      setOptimizeResult(r.data.optimizedPortfolio || []);
    } catch (err) {
      setOptimizeError(err.response?.data?.error || 'We could not work out a mix right now.');
    } finally {
      setOptimizing(false);
    }
  };

  const balance = portfolioData?.balance ?? 0;
  const totalPnl = portfolioData?.totalPnl ?? 0;
  const returnsPct = portfolioData?.totalInvested > 0
    ? ((totalPnl / portfolioData.totalInvested) * 100).toFixed(2)
    : '0.00';

  // Sector allocation for pie chart
  const sectorData = holdings.reduce((acc, h) => {
    const sector = h.sector || 'Other';
    const val = h.currentValue || 0;
    const existing = acc.find((s) => s.name === sector);
    if (existing) existing.value += val;
    else acc.push({ name: sector, value: val });
    return acc;
  }, []);

  if (!portfolioData) {
    return (
      <div className="page fade-in">
        <h1 className="page-title">Portfolio</h1>
        <PageState error={loadFailed && 'We could not load your portfolio.'} onRetry={retry}>
          Loading portfolio…
        </PageState>
      </div>
    );
  }

  return (
    <div className="page fade-in">
      <h1 className="page-title">Portfolio</h1>

      <div className="port-summary">
        <div className="card port-stat">
          <div className="val mono">₹{(balance / 100000).toFixed(2)}L</div>
          <div className="lbl">Practice cash left (L = <Term id="lakh">lakh</Term>)</div>
        </div>
        <div className="card port-stat">
          <div className={`val mono ${totalPnl >= 0 ? 'positive' : 'negative'}`}>
            {totalPnl >= 0 ? '+' : ''}₹{totalPnl.toFixed(0)}
          </div>
          <div className="lbl">Total <Term id="pnl">P&L</Term> on your shares</div>
        </div>
        <div className="card port-stat">
          <div className={`val mono ${parseFloat(returnsPct) >= 0 ? 'positive' : 'negative'}`}>
            {parseFloat(returnsPct) >= 0 ? '+' : ''}{returnsPct}%
          </div>
          <div className="lbl">Gain or loss on what you paid</div>
        </div>
        <div className="card port-stat">
          <div className="val">{holdings.length}</div>
          <div className="lbl">Companies you own</div>
        </div>
      </div>

      <div className="grid-2" style={{ marginBottom: '20px' }}>
        {/* Holdings Table */}
        <div className="card" style={{ gridColumn: '1 / -1' }}>
          <div className="card-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            Shares you own
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-sm" onClick={handleTradeHistoryToggle}>
                {showHistory ? 'Hide' : 'Show'} Trade History
              </button>
              <button className="btn btn-primary btn-sm" onClick={handleOptimize} disabled={optimizing || holdings.length === 0}>
                {optimizing ? 'Working it out...' : 'Compare a different mix'}
              </button>
            </div>
          </div>

          {optimizeError && (
            <p role="alert" style={{ color: 'var(--red)', fontSize: '0.85rem', marginBottom: '8px' }}>
              {optimizeError.replace(/\.(NS|BO)\b/g, '')}
            </p>
          )}

          {holdings.length === 0 ? (
            <p style={{ padding: '20px', color: 'var(--text2)' }}>
              You own no shares yet. Go to <Link to={`${APP_BASE}/stocks`}><strong>Stocks</strong></Link> and make your first trade!
            </p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr><th>Share</th><th>Business type</th><th>How many</th><th><Term id="average-cost">Avg cost</Term></th><th>Last price</th><th>Worth now</th><th>P&L</th><th>P&L %</th></tr>
                </thead>
                <tbody>
                  {holdings.map((h) => (
                    <tr key={h.ticker}>
                      <td className="holding-ticker-cell">
                        <HoldingTickerMenu
                          holding={h}
                          onAiOverview={handleAiOverview}
                          onViewCharts={handleViewCharts}
                        />
                      </td>
                      <td><span className="badge badge-gray">{h.sector}</span></td>
                      <td>{h.qty}</td>
                      <td className="mono">₹{h.avg?.toFixed(2)}</td>
                      {h.ltp == null ? (
                        <>
                          <td>No price yet</td>
                          <td className="mono">₹{h.currentValue?.toFixed(2)} at cost</td>
                          <td>No price yet</td>
                          <td>No price yet</td>
                        </>
                      ) : (
                        <>
                          <td className="mono">₹{h.ltp.toFixed(2)}</td>
                          <td className="mono">₹{h.currentValue?.toFixed(2)}</td>
                          <td className={`mono ${h.pnl >= 0 ? 'positive' : 'negative'}`}>
                            {h.pnl >= 0 ? '+' : ''}₹{h.pnl?.toFixed(2)}
                          </td>
                          <td className={`mono ${h.pnlPct >= 0 ? 'positive' : 'negative'}`}>
                            {h.pnlPct >= 0 ? '+' : ''}{h.pnlPct?.toFixed(2)}%
                          </td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {holdings.length > 0 && (
            <p style={{ padding: '12px 0 0', fontSize: '0.82rem', color: 'var(--text2)' }}>
              Prices are from the <Term id="market-date">market date</Term>, not today.
            </p>
          )}
          {holdings.some((h) => h.ltp == null) && (
            <p style={{ padding: '12px 0 0', fontSize: '0.82rem', color: 'var(--text2)' }}>
              No price yet: we have no closing price for this stock, so it cannot be sold until one arrives.
              It is counted at what you paid.
            </p>
          )}
        </div>
      </div>

      {/* Sector Pie + Optimizer */}
      {(sectorData.length > 0 || optimizeResult) && (
        <div className="portfolio-insights-grid">
          {sectorData.length > 0 && (
            <div className="card portfolio-sector-card">
              <div className="card-title">Your money by type of business</div>
              <p style={{ fontSize: '0.82rem', color: 'var(--text2)' }}>
                Spreading it across several is called <Term id="diversification">diversification</Term>.
              </p>
              <div className="portfolio-sector-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={sectorData} cx="50%" cy="50%" outerRadius={80} dataKey="value" nameKey="name">
                      {sectorData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={SECTOR_COLORS[index % SECTOR_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v) => `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`} />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {optimizeResult && (
            <div className="card portfolio-optimize-card">
              <div className="card-title portfolio-optimize-title">
                A mix worked out from past prices
              </div>
              {optimizeMeta?.optimization && (
                <p className="portfolio-optimize-meta">
                  Worked out from prices on {optimizeMeta.optimization.historyDays} days when the market was open.
                  Over that time, the shares in this mix changed in price by about{' '}
                  {(optimizeMeta.optimization.portfolioExpectedReturn * 100).toFixed(1)}% a year, counting bigger
                  holdings more. The value of the mix jumped around by about{' '}
                  {(optimizeMeta.optimization.portfolioVolatility * 100).toFixed(1)}% in a year. Its{' '}
                  <Term id="sharpe">Sharpe ratio</Term> is {optimizeMeta.optimization.sharpeRatio}, counting a safe
                  deposit as {Math.round(optimizeMeta.optimization.riskFreeRate * 100)}% a year. The past does not tell
                  you what comes next, and this is not advice.
                </p>
              )}
              <div className="portfolio-optimize-scroll">
                {optimizeResult.map((item) => (
                  <div key={item.ticker} className="opt-item">
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span className="ticker mono">{item.ticker?.replace('.NS', '')}</span>
                      <span className="action">
                        {{ BUY: 'Bigger share', SELL: 'Smaller share', HOLD: 'About the same' }[item.action]}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text3)', margin: '4px 0' }}>
                      Now {item.currentAlloc}% of your money, in this mix {item.targetAlloc}%
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Trade History */}
      {showHistory && (
        <div id="portfolioTradeHistory" className="card portfolio-trade-history">
          <div className="card-title">Trade History</div>
          {!tradeHistory ? (
            <PageState error={historyFailed && 'We could not load your trade history.'} onRetry={retry}>
              Loading trade history…
            </PageState>
          ) : tradeHistory.length === 0 ? (
            <p style={{ padding: '12px', color: 'var(--text2)' }}>No trades yet.</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr><th>Date</th><th>Share</th><th>Buy or sell</th><th>How many</th><th>Price each</th><th>Total</th><th>Your reason</th></tr>
                </thead>
                <tbody>
                  {tradeHistory.map((t) => (
                    <tr key={t.id}>
                      <td style={{ fontSize: '0.78rem' }}>{new Date(t.timestamp).toLocaleDateString('en-IN')}</td>
                      <td className="mono" style={{ fontWeight: 700 }}>{t.stock?.displayTicker}</td>
                      <td><span className={`badge ${t.side === 'BUY' ? 'badge-green' : 'badge-red'}`}>{t.side}</span></td>
                      <td>{t.quantity}</td>
                      <td className="mono">₹{t.executionPrice?.toFixed(2)}</td>
                      <td className="mono">₹{t.totalValue?.toFixed(2)}</td>
                      <td style={{ fontSize: '0.78rem', color: 'var(--text3)' }}>{t.reason || 'None'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default Portfolio;
