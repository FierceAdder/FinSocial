import { useNavigate } from 'react-router-dom';

import { APP_BASE } from '../constants/routes';

function sentimentClass(s) {
  const v = (s || '').toLowerCase();
  if (v.includes('bull') || v === 'positive') return 'news-sentiment-bull';
  if (v.includes('bear') || v === 'negative') return 'news-sentiment-bear';
  return 'news-sentiment-neutral';
}

function sentimentLabel(s) {
  const v = (s || 'neutral').toLowerCase();
  if (v.includes('bull') || v === 'positive') return 'Bullish';
  if (v.includes('bear') || v === 'negative') return 'Bearish';
  return 'Neutral';
}

const newsDate = (date) => new Date(date).toLocaleDateString('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric',
});

export default function NewsFeed({ articles = [], loading = false, error = null }) {
  const navigate = useNavigate();

  return (
    <div className="news-feed">
      <div style={{ marginBottom: '10px', fontSize: '0.75rem', color: 'var(--text3)' }}>Headlines up to the market date</div>

      {error && <div className="news-feed-error">{error}</div>}

      {loading && articles.length === 0 ? (
        <div style={{ padding: '16px', color: 'var(--text3)', fontSize: '0.85rem' }}>Loading market news…</div>
      ) : articles.length === 0 ? (
        <div style={{ padding: '16px', color: 'var(--text3)', fontSize: '0.85rem' }}>
          No headlines for the market date.
        </div>
      ) : (
        articles.map((a) => (
          <article key={a.id} className="news-item">
            <div className="news-item-header">
              <span className={`news-sentiment ${sentimentClass(a.sentiment)}`}>{sentimentLabel(a.sentiment)}</span>
              <span className="news-source">{a.source}</span>
              <span className="news-time">{newsDate(a.publishedAt)}</span>
            </div>
            <h4 className="news-title">
              <a href={a.url} target="_blank" rel="noopener noreferrer">{a.title}</a>
            </h4>
            {(a.summary || a.description) && (
              <p className="news-summary">{a.summary || a.description}</p>
            )}
            {a.tickers?.length > 0 && (
              <div className="news-tickers">
                {a.tickers.slice(0, 4).map((t) => (
                  <button
                    key={t}
                    type="button"
                    className="news-ticker-chip mono"
                    onClick={() => navigate(`${APP_BASE}/stocks?ticker=${encodeURIComponent(t)}`)}
                  >
                    {t.replace(/\.NS$|\.BO$/i, '')}
                  </button>
                ))}
              </div>
            )}
          </article>
        ))
      )}
    </div>
  );
}
