import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import useStore from '../store';
import { shared, disconnectSocket } from './socketState';

/** Production: set VITE_BACKEND_URL to your API origin (e.g. https://xxx.onrender.com). Vercel cannot proxy WebSockets. */
function socketBaseUrl() {
  const raw = import.meta.env.VITE_BACKEND_URL;
  if (typeof raw === 'string' && raw.trim()) return raw.replace(/\/$/, '');
  return undefined;
}

function ensureSocket(token) {
  if (!token) {
    disconnectSocket();
    return null;
  }

  if (shared.socket && shared.token === token) {
    return shared.socket;
  }

  disconnectSocket();

  const origin = socketBaseUrl();
  const opts = { auth: { token }, transports: ['websocket', 'polling'] };
  // No origin → same host as the page (local dev: Vite proxies /socket.io)
  shared.socket = origin ? io(origin, opts) : io(opts);
  shared.token = token;
  return shared.socket;
}

export function useSocket(eventHandlers = {}) {
  const token = useStore((s) => s.token);
  const handlersRef = useRef(eventHandlers);

  useEffect(() => {
    handlersRef.current = eventHandlers;
  }, [eventHandlers]);

  useEffect(() => {
    const socket = ensureSocket(token);
    if (!socket) return;

    const listenerFns = {};
    for (const event of Object.keys(handlersRef.current)) {
      const listener = (...args) => {
        const fn = handlersRef.current[event];
        if (typeof fn === 'function') fn(...args);
      };
      listenerFns[event] = listener;
      socket.on(event, listener);
    }

    return () => {
      for (const [event, listener] of Object.entries(listenerFns)) {
        socket.off(event, listener);
      }
    };
  }, [token]);

  return ensureSocket(token);
}
