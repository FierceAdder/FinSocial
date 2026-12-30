import { useState, useEffect, useRef } from 'react';
import apiClient from '../api/client';
import useStore from '../store';
import {
  getTribeChannelsCache,
  getTribeMessagesCache,
  isTribeChannelsFresh,
  isTribeMessagesFresh,
  setTribeChannelsCache,
  setTribeMessagesCache,
} from '../utils/appCache';
import { useSocket } from '../hooks/useSocket';
import { sendChatMessage } from '../utils/sendChatMessage';
import TribePollCard from '../components/TribePollCard';
import FinBotMessage from '../components/FinBotMessage';
import RoundCard from '../components/RoundCard';
import { displayName } from '../utils/displayName';
import MentorBadge from '../components/MentorBadge';
import Modal from '../components/Modal';
import Term from '../components/Term';

function tallyFromVotes(options, votes) {
  const counts = {};
  (options || []).forEach((o) => {
    counts[o] = 0;
  });
  if (votes && typeof votes === 'object' && !Array.isArray(votes)) {
    Object.values(votes).forEach((v) => {
      if (typeof v === 'string' && counts[v] !== undefined) counts[v] += 1;
    });
  }
  return counts;
}

/** /poll Question/opt1/opt2/opt3 OR /poll Question | opt1 | opt2 */
function parsePollCommand(body) {
  const rest = body.slice(6).trim();
  if (!rest) return null;
  if (rest.includes('|')) {
    const parts = rest.split('|').map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2) return { question: parts[0], options: parts.slice(1) };
    return null;
  }
  const parts = rest.split('/').map((s) => s.trim()).filter(Boolean);
  if (parts.length >= 2) return { question: parts[0], options: parts.slice(1) };
  return null;
}

/** A room description with IPO and SIP explained where they are written. */
const withTerms = (text) => text.split(/\b(IPOs?|SIPs?)\b/).map((part, i) => (
  i % 2 ? <Term key={i} id={part.slice(0, 3).toLowerCase()}>{part}</Term> : part
));

const Tribe = () => {
  const user = useStore((s) => s.user);
  const [channels, setChannels] = useState(
    isTribeChannelsFresh(user?.id) ? getTribeChannelsCache() : [],
  );
  const [channelsLoading, setChannelsLoading] = useState(!isTribeChannelsFresh(user?.id));
  const [channelsError, setChannelsError] = useState(null);
  const [currentChannel, setCurrentChannel] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState(null);
  const [typingUsers, setTypingUsers] = useState([]);
  const [finbotWriting, setFinbotWriting] = useState(false);
  const [startingRound, setStartingRound] = useState(false);
  const [pollModal, setPollModal] = useState(false);
  const [pollQ, setPollQ] = useState('');
  const [pollOptions, setPollOptions] = useState('');
  const [pollError, setPollError] = useState('');
  const [creatingPoll, setCreatingPoll] = useState(false);
  const pollBusy = useRef(false); // set at once, so a double Enter cannot create two polls
  const pollFormOpen = useRef(false);
  const [voteError, setVoteError] = useState(null); // { pollId, message }
  const [pollCountOverrides, setPollCountOverrides] = useState({});
  const messagesEndRef = useRef(null);
  const typingTimeout = useRef(null);
  const channelIdRef = useRef(null);

  useEffect(() => {
    channelIdRef.current = currentChannel?.id ?? null;
  }, [currentChannel?.id]);

  const socket = useSocket({});
  const [live, setLive] = useState(Boolean(socket?.connected));

  useEffect(() => {
    if (!socket) return undefined;
    const update = () => setLive(socket.connected);
    const down = () => {
      setLive(false);
      setFinbotWriting(false); // the "done" event cannot reach us now
    };
    update();
    socket.on('connect', update);
    socket.on('disconnect', down);
    return () => {
      socket.off('connect', update);
      socket.off('disconnect', down);
    };
  }, [socket]);

  useEffect(() => {
    let cancelled = false;
    const silent = isTribeChannelsFresh(user?.id);
    if (!silent) {
      setChannelsLoading(true);
      setChannelsError(null);
    }
    apiClient
      .get('/tribe/channels')
      .then((r) => {
        if (cancelled) return;
        const list = Array.isArray(r.data) ? r.data : [];
        setChannels(list);
        setTribeChannelsCache(list, user?.id);
        if (list.length > 0) {
          // ?room=<slug> opens that room, e.g. from the first steps on Home.
          const wanted = new URLSearchParams(window.location.search).get('room');
          setCurrentChannel((prev) => prev || list.find((c) => c.slug === wanted) || list[0]);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setChannels([]);
        setChannelsError(
          err.response?.data?.error || err.message || 'Could not load channels',
        );
      })
      .finally(() => {
        if (!cancelled) setChannelsLoading(false);
      });
    return () => { cancelled = true; };
  }, [user?.id]);

  useEffect(() => {
    if (!currentChannel || !socket) return;

    setPollCountOverrides({});
    setSendError(null);
    setVoteError(null);
    setFinbotWriting(false);

    const msgCache = getTribeMessagesCache(currentChannel.id);
    let left = false;
    setMessages([]);
    if (isTribeMessagesFresh(currentChannel.id, user?.id) && msgCache?.messages) {
      setMessages(msgCache.messages);
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 100);
    }

    // Merged by id, so fetching again after a reconnect adds only what was missed.
    const loadMessages = () => apiClient
      .get(`/tribe/channels/${currentChannel.id}/messages`)
      .then((r) => {
        if (left) return;
        setPollCountOverrides({});
        setMessages((prev) => {
          const byId = new Map([...prev, ...r.data].map((m) => [m.id, m]));
          const next = [...byId.values()].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
          setTribeMessagesCache(currentChannel.id, next);
          return next;
        });
        setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 100);
      })
      .catch(() => undefined);
    loadMessages();

    // The server forgets rooms on reconnect, and only members can send.
    // Fetch once we are back in the room, so nothing falls between the two.
    const rejoin = () => socket.emit('join_room', currentChannel.id, loadMessages);
    socket.on('connect', rejoin);
    if (socket.connected) socket.emit('join_room', currentChannel.id);

    const handleMessage = (msg) => {
      if (msg.channelId != null && msg.channelId !== currentChannel.id) return;
      setMessages((prev) => {
        const next = prev.some((m) => m.id === msg.id) ? prev : [...prev, msg];
        if (next !== prev) setTribeMessagesCache(currentChannel.id, next);
        return next;
      });
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
    };

    const handleTyping = (data) => {
      if (data.roomId !== currentChannel.id || data.userId === user?.id) return;
      setTypingUsers((prev) => {
        if (!prev.includes(data.userId)) return [...prev, data.userId];
        return prev;
      });
      clearTimeout(typingTimeout.current);
      typingTimeout.current = setTimeout(() => setTypingUsers([]), 2500);
    };

    const onPollPayload = ({ message }) => {
      if (!message?.channelId || message.channelId !== channelIdRef.current) return;
      setMessages((prev) => {
        const next = prev.some((m) => m.id === message.id) ? prev : [...prev, message];
        if (next !== prev && channelIdRef.current) {
          setTribeMessagesCache(channelIdRef.current, next);
        }
        return next;
      });
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
    };

    const onPollUpdate = ({ pollId, results }) => {
      setPollCountOverrides((prev) => ({ ...prev, [pollId]: results }));
    };

    const onFinbotWriting = ({ roomId, writing }) => {
      if (roomId === currentChannel.id) setFinbotWriting(writing);
    };

    // A FinBot problem only this user is told about.
    const onFinbotNotice = ({ roomId, message }) => {
      const other = roomId !== currentChannel.id && getTribeChannelsCache().find((c) => c.id === roomId);
      setSendError(other ? `In #${other.name}: ${message}` : message);
    };

    socket.on('finbot:writing', onFinbotWriting);
    socket.on('finbot:notice', onFinbotNotice);
    socket.on('receive_message', handleMessage);
    socket.on('tribe:typing', handleTyping);
    socket.on('tribe:poll', onPollPayload);
    socket.on('tribe:poll_update', onPollUpdate);

    return () => {
      left = true;
      socket.emit('leave_room', currentChannel.id);
      socket.off('connect', rejoin);
      socket.off('finbot:writing', onFinbotWriting);
      socket.off('finbot:notice', onFinbotNotice);
      socket.off('receive_message', handleMessage);
      socket.off('tribe:typing', handleTyping);
      socket.off('tribe:poll', onPollPayload);
      socket.off('tribe:poll_update', onPollUpdate);
    };
  }, [currentChannel, socket, user?.id]);

  const mergeAnnouncement = (message) => {
    if (!message?.id) return;
    setMessages((prev) => {
      const next = prev.some((m) => m.id === message.id) ? prev : [...prev, message];
      if (next !== prev && channelIdRef.current) {
        setTribeMessagesCache(channelIdRef.current, next);
      }
      return next;
    });
    setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
  };

  const handleVote = async (poll, option) => {
    setVoteError(null);
    try {
      const res = await apiClient.post(`/tribe/polls/${poll.id}/vote`, { option });
      const { results } = res.data || {};
      if (results) setPollCountOverrides((prev) => ({ ...prev, [poll.id]: results }));
      if (user?.id) {
        setMessages((prev) =>
          prev.map((m) =>
            m.pollId === poll.id && m.poll
              ? { ...m, poll: { ...m.poll, votes: { ...(m.poll.votes || {}), [user.id]: option } } }
              : m,
          ),
        );
      }
    } catch (err) {
      setVoteError({ pollId: poll.id, message: err.response?.data?.error || 'Your vote was not saved. Try again.' });
    }
  };

  const handleSend = async (e) => {
    e.preventDefault();
    if (!input.trim() || sending) return;

    const content = input.trim();
    setInput('');
    setSending(true);
    setSendError(null);

    const roomId = currentChannel.id;
    const roomName = currentChannel.name;
    const fail = (error) => {
      // Put the text back only if the reader is still in the room it was meant for.
      if (channelIdRef.current === roomId) {
        setInput(content);
        setSendError(error);
      } else {
        const short = content.length > 80 ? `${content.slice(0, 80)}...` : content;
        setSendError(
          <>
            Your message to #{roomName} was not sent: &quot;{short}&quot;. {error}
            {short !== content && (
              <details>
                <summary>Show the full message</summary>
                <div style={{ maxHeight: 120, overflowY: 'auto' }}>{content}</div>
              </details>
            )}
          </>,
        );
      }
    };
    const send = async () => {
      const error = await sendChatMessage(socket, roomId, content);
      if (error) fail(error);
    };

    if (content.startsWith('/poll ')) {
      const parsed = parsePollCommand(content);
      if (parsed && parsed.options.length >= 2) {
        try {
          const { data } = await apiClient.post(`/tribe/channels/${currentChannel.id}/polls`, {
            question: parsed.question,
            options: parsed.options,
          });
          if (data?.announcement) mergeAnnouncement(data.announcement);
        } catch (err) {
          fail(err.response?.data?.error || 'Could not create the poll. Try: /poll Question?|Yes|No');
        }
        setSending(false);
        return;
      }
      fail('To make a poll, type: /poll Your question/Answer1/Answer2 or /poll Question | A | B');
      setSending(false);
      return;
    }

    await send();
    setSending(false);
  };

  const handleTypingInput = (e) => {
    setInput(e.target.value);
    if (socket && currentChannel) {
      socket.emit('tribe:typing', { roomId: currentChannel.id });
    }
  };

  const showPollForm = (open) => {
    pollFormOpen.current = open;
    setPollModal(open);
  };

  const handleCreatePoll = async (e) => {
    e.preventDefault();
    const opts = pollOptions.split(/[,|]/).map((o) => o.trim()).filter(Boolean);
    setPollError('');
    if (!pollQ || opts.length < 2) {
      setPollError('Give a question and at least two options.');
      return;
    }
    if (pollBusy.current) return;
    pollBusy.current = true;
    setCreatingPoll(true);
    const { id: roomId, name: roomName } = currentChannel;
    try {
      const { data } = await apiClient.post(`/tribe/channels/${roomId}/polls`, { question: pollQ, options: opts });
      if (data?.announcement && channelIdRef.current === roomId) mergeAnnouncement(data.announcement);
      showPollForm(false);
      setPollQ('');
      setPollOptions('');
    } catch (err) {
      const message = err.response?.data?.error || 'The poll was not created. Try again.';
      // With the form closed, the room is the only place left to say so.
      if (pollFormOpen.current) setPollError(message);
      else setSendError(`Your poll for #${roomName} was not created. ${message}`);
    } finally {
      pollBusy.current = false;
      setCreatingPoll(false);
    }
  };

  const handleStartRound = async () => {
    const roomId = currentChannel.id;
    setStartingRound(true);
    setSendError(null);
    try {
      const { data } = await apiClient.post(`/tribe/channels/${roomId}/rounds`);
      if (channelIdRef.current === roomId) mergeAnnouncement(data.message);
    } catch (err) {
      if (channelIdRef.current === roomId) setSendError(err.response?.data?.error || 'Could not start a round. Please try again.');
    }
    setStartingRound(false);
  };

  const initials = (u) => {
    if (!u) return '?';
    return ((u.firstName?.[0] || '') + (u.lastName?.[0] || '')).toUpperCase();
  };

  const formatTime = (ts) => new Date(ts).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

  return (
    <div id="tribePage" className="page tribe-page fade-in">
      <h1 className="page-title"><Term id="tribe">Tribe</Term> Rooms</h1>
      <div className="tribe-layout">
        <aside className="tribe-channels">
          <div className="tribe-channels-header">Channels</div>
          <div className="tribe-channel-list">
            {channelsLoading && (
              <div style={{ padding: '12px', color: 'var(--text3)', fontSize: '0.85rem' }}>
                Loading channels…
              </div>
            )}
            {!channelsLoading && channelsError && (
              <div style={{ padding: '12px', color: 'var(--red)', fontSize: '0.85rem', lineHeight: 1.5 }}>
                {channelsError}
              </div>
            )}
            {!channelsLoading && !channelsError && channels.length === 0 && (
              <div style={{ padding: '12px', color: 'var(--text3)', fontSize: '0.85rem', lineHeight: 1.5 }}>
                No channels available. Try refreshing the page.
              </div>
            )}
            {!channelsLoading && !channelsError && channels.map((ch) => (
              <button
                key={ch.id}
                type="button"
                className={`tribe-channel-item ${currentChannel?.id === ch.id ? 'active' : ''}`}
                onClick={() => setCurrentChannel(ch)}
              >
                <span>#</span> {ch.name}
              </button>
            ))}
          </div>
          <div className="tribe-channel-tips">
            <div style={{ fontSize: '0.75rem', color: 'var(--text3)', padding: '12px', lineHeight: 1.6 }}>
              <strong>Commands:</strong><br />
              @finbot: AI assistant<br />
              /poll Question/Yes/No/… or /poll Question | Yes | No
          </div>
        </div>
        </aside>

        <div className="tribe-chat">
          <div className="tribe-room-picker">
            <label htmlFor="tribeRoom">Room</label>
            <select
              id="tribeRoom"
              className="form-input"
              value={currentChannel?.id ?? ''}
              disabled={channels.length === 0}
              onChange={(e) => setCurrentChannel(channels.find((ch) => ch.id === e.target.value))}
            >
              {channels.length === 0 && (
                <option value="">{channelsLoading ? 'Loading rooms…' : 'No rooms'}</option>
              )}
              {channels.map((ch) => (
                <option key={ch.id} value={ch.id}>{ch.name}</option>
              ))}
            </select>
          </div>
          <div className="tribe-chat-header">
            <span className="tribe-chat-channel-name">
              #{currentChannel?.name || (channelsLoading ? 'Loading…' : channelsError ? 'Unavailable' : 'Select a channel')}
            </span>
            <span className="tribe-chat-desc">
              {currentChannel?.description ? withTerms(currentChannel.description) : channelsError || 'Select a channel from the list'}
            </span>
            <div className="tribe-online-badge">
              <span className="online-dot" style={live ? undefined : { background: 'var(--text3)' }} />
              <span role="status" style={{ fontSize: '0.75rem', color: 'var(--text3)' }}>{live ? 'Live' : 'Offline'}</span>
            </div>
            {currentChannel && (
              <button type="button" className="btn btn-sm" onClick={() => { setPollError(''); showPollForm(true); }} style={{ marginLeft: 'auto' }}>
                Create Poll
              </button>
            )}
            {currentChannel && (
              <button type="button" className="btn btn-sm" onClick={handleStartRound} disabled={startingRound}>
                {startingRound ? 'Starting…' : 'Start a round'}
              </button>
            )}
          </div>
          
          <div className="tribe-messages">
            {messages.length === 0 ? (
              <div className="tribe-empty">
                No messages yet. Say hello to start the chat.
              </div>
            ) : (
              messages.map((msg, idx) => {
                if (msg.isBot) {
                  return (
                    <div key={msg.id} className="msg-row msg-bot">
                      <div className="msg-av" aria-hidden="true">FB</div>
                      <div className="msg-body">
                        <div className="msg-meta">
                          <span className="msg-sender">FinBot, automated</span>
                          <span className="msg-time">{formatTime(msg.timestamp)}</span>
                        </div>
                        <FinBotMessage role="bot" content={msg.content} />
                      </div>
                    </div>
                  );
                }

                const msgUser = msg.user;
                const isMe = msgUser?.id === user?.id || msg.userId === user?.id;
                const name = displayName(msgUser);
                const verified = msgUser?.isVerified;
                const showPollCard = Boolean(msg.pollId && msg.poll);
                const pollCountsRaw = pollCountOverrides[msg.pollId] ?? tallyFromVotes(msg.poll?.options, msg.poll?.votes);
                const userVote = msg.poll?.votes && user?.id ? msg.poll.votes[user.id] : null;

                return (
                  <div key={msg.id || idx} className={`msg-row ${isMe ? 'msg-me' : ''}`}>
                    {!isMe && <div className="msg-av">{msgUser ? initials(msgUser) : '?'}</div>}
                    <div className="msg-body">
                      {showPollCard ? (
                        <>
                          {!isMe && (
                            <>
                              <div className="msg-meta">
                                <span className="msg-sender">
                                  {name}
                                  {verified && <MentorBadge />}
                                </span>
                                <span className="msg-time">{formatTime(msg.timestamp)}</span>
                              </div>
                              <div className={`msg-bubble poll-bubble`}>
                                <TribePollCard
                                  poll={msg.poll}
                                  counts={pollCountsRaw}
                                  userVote={userVote}
                                  disabled={!user?.id}
                                  onVote={(opt) => handleVote(msg.poll, opt)}
                                />
                                {voteError?.pollId === msg.pollId && <p className="form-error" role="alert">{voteError.message}</p>}
                              </div>
                            </>
                          )}
                          {isMe && (
                            <>
                              <div className={`msg-bubble poll-bubble mine`}>
                                <TribePollCard
                                  poll={msg.poll}
                                  counts={pollCountsRaw}
                                  userVote={userVote}
                                  disabled={!user?.id}
                                  onVote={(opt) => handleVote(msg.poll, opt)}
                                />
                                {voteError?.pollId === msg.pollId && <p className="form-error" role="alert">{voteError.message}</p>}
                              </div>
                              <div className="msg-time-me">{formatTime(msg.timestamp)}</div>
                            </>
                          )}
                        </>
                      ) : (
                        <>
                          {!isMe && (
                            <div className="msg-meta">
                              <span className="msg-sender">
                                {name}
                                {verified && <MentorBadge />}
                              </span>
                              <span className="msg-time">{formatTime(msg.timestamp)}</span>
                            </div>
                          )}
                          {msg.roundId ? (
                            <div className="msg-bubble round-bubble">
                              <RoundCard roundId={msg.roundId} channelId={msg.channelId} socket={socket} />
                            </div>
                          ) : (
                            <div className={`msg-bubble ${isMe ? 'mine' : ''}`}>
                              {msg.content}
                            </div>
                          )}
                          {isMe && <div className="msg-time-me">{formatTime(msg.timestamp)}</div>}
                        </>
                      )}
                </div>
                  </div>
                );
              })
            )}
            {typingUsers.length > 0 && <div className="tribe-typing">Someone is typing...</div>}
            <div className="tribe-typing" role="status">{finbotWriting ? 'FinBot is writing' : ''}</div>
            <div ref={messagesEndRef} />
          </div>

          {sendError && (
            <div className="news-feed-error" role="alert" style={{ margin: '0 16px', overflowWrap: 'anywhere' }}>
              {sendError}
            </div>
          )}

          <form className="tribe-input-bar" onSubmit={handleSend}>
              <input 
              className="tribe-msg-input"
              placeholder={currentChannel ? `Message #${currentChannel.name}… (@finbot or /poll)` : 'Select a channel...'}
              value={input}
              onChange={handleTypingInput}
              disabled={!currentChannel}
              readOnly={sending}
            />
            <button className="tribe-send-btn" type="submit" aria-label="Send message" disabled={!input.trim() || !currentChannel || sending}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" />
              </svg>
            </button>
          </form>
        </div>
      </div>

      {pollModal && (
        <Modal title={`Create Poll in #${currentChannel?.name}`} onClose={() => showPollForm(false)}>
          <form onSubmit={handleCreatePoll}>
            <div className="form-group">
              <label className="form-label" htmlFor="poll-question">Poll Question</label>
              <input id="poll-question" className="form-input" type="text" placeholder="Buy/Sell/Hold RELIANCE?" value={pollQ} onChange={(e) => setPollQ(e.target.value)} required />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="poll-options">Options (comma or | separated)</label>
              <input id="poll-options" className="form-input" type="text" placeholder="Buy, Sell, Hold" value={pollOptions} onChange={(e) => setPollOptions(e.target.value)} required />
            </div>
            {pollError && <p className="form-error" role="alert">{pollError}</p>}
            <button className="btn btn-primary" type="submit" aria-disabled={creatingPoll || undefined}>{creatingPoll ? 'Creating…' : 'Create Poll'}</button>
          </form>
        </Modal>
      )}
    </div>
  );
};

export default Tribe;
