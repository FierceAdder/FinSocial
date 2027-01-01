import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import apiClient from '../api/client';
import useStore from '../store';
import { APP_BASE } from '../constants/routes';
import MentorBadge from './MentorBadge';
import PageState from './PageState';
import Term from './Term';

const PERIODS = [
  { id: 'weekly', tab: '7 days', span: 'in the last 7 days', caption: 'Blind Replay calls made in the last 7 days.' },
  { id: 'monthly', tab: '30 days', span: 'in the last 30 days', caption: 'Blind Replay calls made in the last 30 days.' },
  { id: 'alltime', tab: 'All time', span: 'yet', caption: 'All Blind Replay calls.' },
];
const NEEDED = 20; // calls before a player is ranked, as the server has it
const BOARD_SIZE = 10; // as the server has it

const percent = (v) => `${Math.round(v * 100)}%`;

/** Why the signed-in player has no row, from their all-time number of calls. */
function notRanked(period, n, full) {
  if (n < NEEDED) {
    const left = NEEDED - n;
    const here = period.id === 'alltime' ? '' : ` This board counts only calls made ${period.span}.`;
    return `You are not ranked yet. You need ${left} more ${left === 1 ? 'call' : 'calls'} (${n} of ${NEEDED} so far, all time).${here}`;
  }
  const allTime = period.id === 'alltime';
  if (full) {
    return allTime
      ? `You are not on this board. It shows the top ${BOARD_SIZE} and updates every hour.`
      : `You are not on this board. It shows the top ${BOARD_SIZE}, and takes ${NEEDED} calls made ${period.span}.`;
  }
  return allTime
    ? 'The board updates every hour. You appear at the next update.'
    : `The board updates every hour. You appear at the next update if you made ${NEEDED} calls ${period.span}.`;
}

export default function Leaderboard() {
  const userId = useStore((s) => s.user?.id);
  const [periodId, setPeriodId] = useState('weekly');
  const [boards, setBoards] = useState({}); // period -> rows, or null when the request failed
  const [attempt, setAttempt] = useState(0);
  const [myCalls, setMyCalls] = useState(null);

  useEffect(() => {
    apiClient.get(`/leaderboard?period=${periodId}`)
      .then((r) => setBoards((b) => ({ ...b, [periodId]: Array.isArray(r.data) ? r.data : null })))
      .catch(() => setBoards((b) => ({ ...b, [periodId]: b[periodId] ?? null })));
  }, [periodId, attempt]);

  useEffect(() => {
    // Only the line under the board needs this, so a failure just leaves the line out.
    apiClient.get('/rounds/me').then((r) => setMyCalls(r.data.n)).catch(() => {});
  }, []);

  const period = PERIODS.find((p) => p.id === periodId);
  const rows = boards[periodId];
  const retry = () => {
    setBoards((b) => ({ ...b, [periodId]: undefined }));
    setAttempt((a) => a + 1);
  };

  return (
    <div className="card leaderboard-card">
      <div className="card-title"><Term id="blind-replay">Blind Replay</Term> leaderboard</div>
      <div className="leaderboard-tabs" role="group" aria-label="Period">
        {PERIODS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`lb-tab ${p.id === periodId ? 'active' : ''}`}
            aria-pressed={p.id === periodId}
            onClick={() => setPeriodId(p.id)}
          >
            {p.tab}
          </button>
        ))}
      </div>
      <p className="lb-note">{period.caption} Updates every hour.</p>

      {!rows?.length ? (
        <PageState error={rows === null && 'We could not load the leaderboard.'} onRetry={retry}>
          {rows === undefined ? 'Loading leaderboard…' : (
            <>
              Nobody is ranked yet. <Link to={`${APP_BASE}/replay`}>Play Blind Replay</Link>
            </>
          )}
        </PageState>
      ) : (
        <>
          <ol className="dashboard-lb-scroll" aria-label="Ranked players">
            {rows.map((row) => <Row key={row.userId} row={row} isYou={row.userId === userId} />)}
          </ol>
          <p className="lb-note">
            Right: share of calls that were right. <Term id="baseline">Baseline</Term>: the score from always giving the most
            common answer on the same charts. Order allows for luck, so a long record can beat a higher short one.
            {rows.some((r) => r.user?.isVerified) && ' Mentor: beat the baseline by more than chance would usually explain, over 100 or more calls of all time.'}
          </p>
        </>
      )}

      {rows && myCalls !== null && !rows.some((r) => r.userId === userId) && (
        <p className="lb-note lb-mine">{notRanked(period, myCalls, rows.length >= BOARD_SIZE)}</p>
      )}
    </div>
  );
}

function Row({ row, isYou }) {
  const u = row.user;
  return (
    <li>
      <Link to={`${APP_BASE}/profile/${row.userId}`} className={`lb-row ${isYou ? 'lb-you' : ''}`}>
        <span className="lb-rank">{row.rank}</span>
        <span className="lb-avatar" aria-hidden>{u?.firstName?.[0]}{u?.lastName?.[0]}</span>
        <span className="lb-info">
          <span className="lb-name">
            {u ? `${u.firstName} ${u.lastName}` : 'Unknown'}
            {isYou && <span className="lb-you-tag">You</span>}
            {u?.isVerified && <MentorBadge plain />}
          </span>
          <span className="lb-stats">{row.calls} calls · baseline {percent(row.baseline)}</span>
        </span>
        <span className="lb-rate mono">{percent(row.hitRate)} right</span>
      </Link>
    </li>
  );
}
