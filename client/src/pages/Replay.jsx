import { useCallback, useEffect, useRef, useState } from 'react';
import apiClient from '../api/client';
import PageState from '../components/PageState';
import ReplayRound from '../components/ReplayRound';
import ReplayRecord from '../components/ReplayRecord';
import Term from '../components/Term';
import './replayPage.css';

const NAME = { UP: 'Up', FLAT: 'Flat', DOWN: 'Down' };

const explain = (error, fallback) => (error.response?.status === 429
  ? 'Too many requests. Wait a moment, then try again.'
  : fallback);

export default function Replay() {
  const [round, setRound] = useState(null);
  const [reveal, setReveal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [callError, setCallError] = useState(null);
  const [loadError, setLoadError] = useState(null);
  // Set after a 409: what was just pressed, and the saved call's reason once it has been read.
  const [saved, setSaved] = useState(null);
  const [record, setRecord] = useState(null);
  const [recordError, setRecordError] = useState(false);
  const retriedFirst = useRef(false);
  const playRef = useRef(null);
  // A reply is used only if no newer round was asked for and the page is still open.
  const roundRequest = useRef(0);
  const recordRequest = useRef(0);

  const loadRecord = useCallback(async () => {
    const mine = ++recordRequest.current;
    try {
      const { data } = await apiClient.get('/rounds/me');
      if (mine !== recordRequest.current) return;
      setRecord(data);
      setRecordError(false);
    } catch {
      if (mine !== recordRequest.current) return;
      setRecordError(true);
    }
  }, []);

  const loadRound = useCallback(async () => {
    const mine = ++roundRequest.current;
    try {
      const { data } = await apiClient.get('/rounds/next');
      if (mine !== roundRequest.current) return;
      setRound(data);
      setReveal(null);
      setCallError(null);
      setLoadError(null);
      setSaved(null);
    } catch (error) {
      if (mine !== roundRequest.current) return;
      setLoadError(explain(error, error.response?.status === 503
        ? 'There is no practice chart to play right now. Please try again later.'
        : 'Could not load a chart. Check your connection and try again.'));
    }
    setBusy(false);
  }, []);

  useEffect(() => {
    loadRound();
    loadRecord();
    return () => {
      roundRequest.current += 1;
      recordRequest.current += 1;
    };
  }, [loadRound, loadRecord]);

  const next = () => {
    if (busy) return;
    setBusy(true);
    loadRound();
  };

  const retryFirstLoad = () => {
    retriedFirst.current = true;
    setBusy(true);
    loadRound();
  };

  // ReplayRound only moves focus when a round replaces another, and the retry button is now gone.
  useEffect(() => {
    if (round && retriedFirst.current) {
      retriedFirst.current = false;
      playRef.current.querySelector('h2').focus();
    }
  }, [round]);

  // The round already has a call, so this only reads it.
  const loadAnswer = async (pressed) => {
    const mine = roundRequest.current;
    setBusy(true);
    try {
      const { data } = await apiClient.get(`/rounds/${round.id}`);
      if (mine !== roundRequest.current) return;
      if (!data.reveal) throw new Error('no reveal');
      setReveal(data.reveal);
      setSaved({ pressed, reason: data.reason });
      setCallError(null);
      loadRecord();
    } catch (error) {
      if (mine !== roundRequest.current) return;
      setCallError(`Your call was saved, but the answer could not be loaded.${error.response?.status === 429 ? ' Wait a moment first.' : ''}`);
    }
    setBusy(false);
  };

  const call = async ({ direction, reason }) => {
    const mine = roundRequest.current;
    setBusy(true);
    try {
      const { data } = await apiClient.post(`/rounds/${round.id}/call`, { direction, reason });
      if (mine !== roundRequest.current) return;
      setReveal(data);
      setCallError(null);
      loadRecord();
    } catch (error) {
      if (mine !== roundRequest.current) return;
      // 409: this round already has a call (another tab, or a lost reply), so show that one.
      if (error.response?.status === 409) {
        setSaved({ pressed: direction });
        await loadAnswer(direction);
        return;
      }
      setCallError(explain(error, 'Could not send your call. Check your connection and try again.'));
    }
    setBusy(false);
  };

  const savedNote = !saved || !reveal ? undefined
    : saved.pressed === reveal.direction
      ? 'Your call on this chart was already saved. Only the first call counts.'
      : `You just pressed ${NAME[saved.pressed]}, but this chart already had your call saved as ${NAME[reveal.direction]}. Only the first call counts.`;

  return (
    <div className="page fade-in replay-page">
      <header className="replay-page-head">
        <h1 className="page-title"><Term id="blind-replay">Blind Replay</Term></h1>
        <p>Read 90 days of a chart, call the next 5, then see which company it was.</p>
      </header>

      <div className="replay-page-grid">
        <div className="replay-page-play" ref={playRef}>
          {!round && (
            <PageState error={loadError} onRetry={retryFirstLoad} busy={busy}>Loading a chart…</PageState>
          )}
          {round && (
            <>
              <ReplayRound
                round={round}
                onCall={call}
                reveal={reveal}
                onNext={next}
                busy={busy}
                error={callError}
                savedReason={reveal && saved ? saved.reason : undefined}
                savedNote={savedNote}
                onLoadAnswer={saved && !reveal ? () => loadAnswer(saved.pressed) : undefined}
              />
              {loadError && <PageState error={loadError} onRetry={next} busy={busy} />}
            </>
          )}
        </div>
        <aside className="replay-page-side">
          {record && <ReplayRecord record={record} />}
          {recordError && <PageState error="Your record could not be loaded." onRetry={loadRecord} />}
        </aside>
      </div>

      <p className="replay-page-foot">Prices are at least 31 days old. This is practice, not advice.</p>
    </div>
  );
}
