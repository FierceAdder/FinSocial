import { useCallback, useEffect, useRef, useState } from 'react';
import apiClient from '../api/client';
import PageState from '../components/PageState';
import ReplayRound from '../components/ReplayRound';
import ReplayRecord from '../components/ReplayRecord';
import './replayPage.css';

const explain = (error, fallback) => (error.response?.status === 429
  ? 'Too many requests. Wait a moment, then try again.'
  : fallback);

export default function Replay() {
  const [round, setRound] = useState(null);
  const [reveal, setReveal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [callError, setCallError] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [savedBefore, setSavedBefore] = useState(false);
  const [record, setRecord] = useState(null);
  const [recordError, setRecordError] = useState(false);
  const [firstVisit, setFirstVisit] = useState(null);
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
      setFirstVisit((first) => first ?? data.n === 0);
    } catch {
      if (mine !== recordRequest.current) return;
      setRecord(null);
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
      setSavedBefore(false);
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
    setLoadError(null);
    loadRound();
  };

  const call = async ({ direction, reason }) => {
    const mine = roundRequest.current;
    const stale = () => mine !== roundRequest.current;
    const url = `/rounds/${round.id}`;
    setBusy(true);
    setCallError(null);
    try {
      let answer;
      let saved = false;
      try {
        answer = (await apiClient.post(`${url}/call`, { direction, reason })).data;
      } catch (error) {
        // 409: this round already has a call (another tab, or a lost reply), so show that one.
        if (error.response?.status !== 409 || stale()) throw error;
        answer = (await apiClient.get(url)).data.reveal;
        if (!answer) throw error;
        saved = true;
      }
      if (stale()) return;
      setReveal(answer);
      setSavedBefore(saved);
      loadRecord();
    } catch (error) {
      if (stale()) return;
      setCallError(explain(error, 'Could not send your call. Check your connection and try again.'));
    }
    setBusy(false);
  };

  return (
    <div className="page fade-in replay-page">
      <header className="replay-page-head">
        <h1 className="page-title">Blind Replay</h1>
        {firstVisit !== false && <p>Read 90 days of a chart, call the next 5, then see which company it was.</p>}
      </header>

      <div className="replay-page-grid">
        <div className="replay-page-play">
          {!round && (
            <PageState error={loadError} onRetry={retryFirstLoad}>Loading a chart…</PageState>
          )}
          {round && (
            <>
              {savedBefore && (
                <p className="replay-page-note" role="status">
                  Your call on this chart was already saved. This is the answer to that saved call.
                </p>
              )}
              <ReplayRound round={round} onCall={call} reveal={reveal} onNext={next} busy={busy} error={callError} />
              {loadError && <PageState error={loadError} onRetry={next} />}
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
