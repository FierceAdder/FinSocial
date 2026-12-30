import { useCallback, useEffect, useRef, useState } from 'react';
import apiClient from '../api/client';
import ReplayRound from './ReplayRound';
import { displayName } from '../utils/displayName';
import './roundCard.css';

const NAME = { UP: 'Up', FLAT: 'Flat', DOWN: 'Down' };
const SEEN_MS = 300; // so scrolling past a long history does not load every card
const BURST_MS = 1000;

function resultLine({ direction, returnPct, outcome, name }) {
  const size = `${Math.abs(returnPct).toFixed(1)}%`;
  const moved = outcome === 'UP' ? `rose ${size}` : outcome === 'DOWN' ? `fell ${size}` : 'stayed flat';
  return `You said ${NAME[direction]}. ${name} ${moved}.`;
}

function RoomCalls({ room }) {
  const { n, countsMine, reasons } = room;
  return (
    <div className="round-room">
      <h3>In this room</h3>
      {n === 0 ? <p>Nobody has made a call from this room&rsquo;s card yet.</p> : (
        <p>
          {n} {n === 1 ? 'call' : 'calls'} from this room: {room.up} Up, {room.flat} Flat, {room.down} Down.
        </p>
      )}
      {!countsMine && <p>You called this chart somewhere else first, so yours is not counted here.</p>}
      {reasons.length > 0 && (
        <ul>
          {reasons.map((r) => (
            <li key={r.id}>
              <span className="msg-sender">
                {displayName(r.user)}
                {r.user.isVerified && <span className="verified-badge" title="Verified Trader">✓</span>}
              </span>
              {r.isMe && ' (you)'}, {NAME[r.direction]}
              <p>{r.reason}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A Blind Replay round posted in a room, played where it is. */
export default function RoundCard({ roundId, channelId, socket }) {
  const ref = useRef(null);
  const latest = useRef(0);
  const follow = useRef(false);
  const [seen, setSeen] = useState(!window.IntersectionObserver);
  const [round, setRound] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [open, setOpen] = useState(true);
  const [toggled, setToggled] = useState(false); // Show or Hide was pressed
  const [room, setRoom] = useState(null);
  const [roomError, setRoomError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const reveal = round?.reveal;
  const showRoom = Boolean(reveal) && open;

  useEffect(() => {
    if (seen) return undefined;
    let timer;
    const observer = new window.IntersectionObserver((entries) => {
      clearTimeout(timer);
      if (entries.at(-1).isIntersecting) timer = setTimeout(() => setSeen(true), SEEN_MS);
    });
    observer.observe(ref.current);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [seen]);

  const load = useCallback(() => apiClient.get(`/rounds/${roundId}`)
    .then(({ data }) => {
      // Measured before the chart makes the card taller: only the latest message, for a reader at the bottom.
      const box = ref.current?.closest('.tribe-messages');
      follow.current = Boolean(box) && box.scrollHeight - box.scrollTop - box.clientHeight < 40
        && !ref.current.closest('.msg-row').nextElementSibling?.matches('.msg-row');
      setRound(data);
      setLoadError(null);
      return data;
    })
    .catch((err) => setLoadError(err.response?.status === 404 ? 'gone' : 'failed')), [roundId]);

  useEffect(() => {
    // An already played round starts as one line.
    if (seen) load().then((data) => { if (data?.reveal) setOpen(false); });
  }, [seen, load]);

  // "nearest" shows the whole card, or its top when it is taller than the chat.
  useEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    ref.current.scrollIntoView?.({ block: 'nearest' });
  }, [round]);

  const loadRoom = useCallback(() => {
    const request = ++latest.current;
    apiClient.get(`/tribe/channels/${channelId}/rounds/${roundId}/calls`)
      .then(({ data }) => {
        if (request !== latest.current) return;
        setRoom(data);
        setRoomError(false);
      })
      .catch(() => { if (request === latest.current) setRoomError(true); });
  }, [channelId, roundId]);

  useEffect(() => {
    if (!showRoom) return undefined;
    loadRoom();
    let timer;
    const soon = () => {
      timer ||= setTimeout(() => {
        timer = undefined;
        loadRoom();
      }, BURST_MS);
    };
    const onCall = (event) => { if (event.roundId === roundId) soon(); };
    socket?.on('tribe:round_call', onCall);
    socket?.on('connect', soon); // calls made while we were away
    return () => {
      clearTimeout(timer);
      socket?.off('tribe:round_call', onCall);
      socket?.off('connect', soon);
    };
  }, [showRoom, loadRoom, socket, roundId]);

  const call = async (choice) => {
    setBusy(true);
    setError(null);
    try {
      const { data } = await apiClient.post(`/rounds/${roundId}/call`, { ...choice, channelId });
      setRound((r) => ({ ...r, reveal: data }));
    } catch (err) {
      // Already called, in another tab or on the Blind Replay page: show that result.
      if (err.response?.status === 409) await load();
      else setError(err.response?.data?.error || 'Your call was not sent. Please try again.');
    }
    setBusy(false);
  };

  let body;
  if (loadError === 'gone') body = <p>This round is no longer available.</p>;
  else if (!round) {
    body = loadError ? (
      <p role="alert">
        The chart could not be loaded. <button type="button" className="btn btn-sm" onClick={load}>Try again</button>
      </p>
    ) : <p>Loading the chart…</p>;
  } else {
    body = (
      <>
        {reveal && (
          <div className="round-line">
            <span>{resultLine(reveal)}</span>
            <button type="button" className="btn btn-sm" aria-expanded={open} onClick={() => { setOpen(!open); setToggled(true); }}>
              {open ? 'Hide' : 'Show'}
            </button>
          </div>
        )}
        {open && (
          // Everyone's split is left out here, so it cannot be read as the room's.
          <ReplayRound
            round={round}
            reveal={reveal && { ...reveal, crowd: null }}
            onCall={call}
            busy={busy}
            error={error}
            shortcuts={false}
            keepFocus={toggled}
          />
        )}
        {showRoom && (room ? <RoomCalls room={room} /> : !roomError && <p>Loading the room&rsquo;s calls…</p>)}
        {showRoom && roomError && (
          <p role="alert">
            The room&rsquo;s calls could not be loaded. <button type="button" className="btn btn-sm" onClick={loadRoom}>Try again</button>
          </p>
        )}
      </>
    );
  }

  return (
    <div className="round-card" ref={ref}>
      <div className="round-title">Blind Replay round</div>
      {body}
    </div>
  );
}
