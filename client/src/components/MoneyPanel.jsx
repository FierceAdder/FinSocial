import useCountUp from '../utils/useCountUp';
import { rupees, signedPct, signedRupees } from '../utils/money';
import Term from './Term';
import './visuals.css';

/** The black panel: everything you have, and how much of it is cash or shares. `data` is GET /portfolio. */
export default function MoneyPanel({ data, headingId = 'money-heading' }) {
  const cash = data.balance ?? 0;
  const holdings = data.holdings ?? [];
  const inShares = data.totalValue ?? 0;
  const pnl = data.totalPnl ?? 0;
  const total = cash + inShares;
  const shown = useCountUp(total);
  const paid = inShares - pnl;
  const share = total > 0 ? (inShares / total) * 100 : 0;

  return (
    <section className="money" aria-labelledby={headingId}>
      <h2 id={headingId}>Your <Term id="paper-trading">practice money</Term></h2>
      <p className="money-total"><span aria-hidden="true">{rupees(shown)}</span><span className="replay-sr">{rupees(total)}</span></p>
      <p className="money-pnl">
        {holdings.length === 0 ? 'All of it is cash. Buy a share and it shows up here.' : (
          <>
            <strong className={pnl >= 0 ? 'is-up' : 'is-down'}>{signedRupees(pnl)}{paid > 0 && ` (${signedPct((pnl / paid) * 100)})`}</strong>
            {' '}<Term id="pnl">P&L</Term> on the shares you hold
          </>
        )}
      </p>
      <div className="money-bar" aria-hidden="true"><span style={{ width: `${share}%` }} /></div>
      <dl className="money-split">
        <div><dt><i className="is-shares" aria-hidden="true" />In shares, {holdings.length} {holdings.length === 1 ? 'company' : 'companies'}</dt><dd>{rupees(inShares)}</dd></div>
        <div><dt><i aria-hidden="true" />Practice cash</dt><dd>{rupees(cash)}</dd></div>
      </dl>
    </section>
  );
}
