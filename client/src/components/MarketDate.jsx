import useMarketDate, { formatMarketDate } from '../hooks/useMarketDate';

/** A native disclosure, so the explanation opens by tap and keyboard. */
export default function MarketDate() {
  const date = useMarketDate();
  if (!date) return null;
  return (
    <details className="market-date">
      <summary>Market date {formatMarketDate(date)}</summary>
      <p>Prices here are real, but run 31 days behind the market. That is so you can learn and practise with them.</p>
    </details>
  );
}
