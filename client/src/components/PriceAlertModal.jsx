import { useState } from 'react';
import apiClient from '../api/client';
import Modal from './Modal';
import Term from './Term';

const PriceAlertModal = ({ stock, onClose, onCreated }) => {
  const [targetPrice, setTargetPrice] = useState(
    stock?.price ? String(Math.round(stock.price)) : '',
  );
  const [direction, setDirection] = useState('ABOVE');
  const [frequency, setFrequency] = useState('ONCE');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiClient.post('/alerts', {
        stockId: stock.id,
        targetPrice: parseFloat(targetPrice),
        direction,
        frequency,
      });
      onCreated?.(res.data);
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create alert');
    } finally {
      setLoading(false);
    }
  };

  const dirHint =
    direction === 'ABOVE'
      ? 'Notify when price rises to or above your target'
      : 'Notify when price falls to or below your target';

  return (
    <Modal title={`Price alert for ${stock.displayTicker}`} onClose={onClose} className="price-alert-modal">
      <p style={{ fontSize: '0.82rem', color: 'var(--text2)', marginBottom: '16px' }}>
        Last price, on the <Term id="market-date">market date</Term>: <span className="mono">₹{stock.price?.toFixed(2)}</span>.
        We check alerts once for each new day of prices. You will get a message in the app and by email.
      </p>

      {error && (
        <div role="alert" style={{ color: 'var(--red)', marginBottom: '12px', fontSize: '0.85rem' }}>{error}</div>
      )}

      <form onSubmit={handleSubmit}>
        <div className="form-group">
          <label className="form-label" htmlFor="alert-price">Target price (₹)</label>
          <input
            id="alert-price"
            className="form-input"
            type="number"
            min="0.01"
            step="0.01"
            value={targetPrice}
            onChange={(e) => setTargetPrice(e.target.value)}
            required
          />
        </div>

        <div className="form-group">
          <label className="form-label">Tell me when the price is</label>
          <div className="trade-tabs">
            <button
              type="button"
              className={`trade-tab ${direction === 'ABOVE' ? 'active' : ''}`}
              onClick={() => setDirection('ABOVE')}
            >
              At or above
            </button>
            <button
              type="button"
              className={`trade-tab ${direction === 'BELOW' ? 'active' : ''}`}
              onClick={() => setDirection('BELOW')}
            >
              At or below
            </button>
          </div>
          <p style={{ fontSize: '0.75rem', color: 'var(--text3)', marginTop: '6px' }}>{dirHint}</p>
        </div>

        <div className="form-group">
          <label className="form-label">How often</label>
          <div className="trade-tabs">
            <button
              type="button"
              className={`trade-tab ${frequency === 'ONCE' ? 'active' : ''}`}
              onClick={() => setFrequency('ONCE')}
            >
              Once
            </button>
            <button
              type="button"
              className={`trade-tab ${frequency === 'EVERY' ? 'active' : ''}`}
              onClick={() => setFrequency('EVERY')}
            >
              Every time
            </button>
          </div>
        </div>

        <button
          className="btn btn-primary"
          style={{ width: '100%', marginTop: '8px' }}
          type="submit"
          disabled={loading}
        >
          {loading ? 'Saving...' : 'Create alert'}
        </button>
      </form>
    </Modal>
  );
};

export default PriceAlertModal;
