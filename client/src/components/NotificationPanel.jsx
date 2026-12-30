import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { X } from 'lucide-react';
import apiClient from '../api/client';
import useStore from '../store';
import { APP_BASE } from '../constants/routes';

function targetFor({ type, payload }) {
  if ((type === 'price_alert' || type === 'signal_alert') && payload?.ticker) return `${APP_BASE}/stocks?ticker=${encodeURIComponent(payload.ticker)}`;
  if (type === 'trade_alert') return `${APP_BASE}/portfolio`;
  if (type === 'forum_answer' && payload?.questionId) return `${APP_BASE}/forum/${payload.questionId}`;
  return null;
}

const NotificationPanel = ({ open, onClose }) => {
  const navigate = useNavigate();
  const closeRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const [notifications, setNotifications] = useState([]);
  const setUnreadCount = useStore((s) => s.setUnreadCount);
  const decrementUnread = useStore((s) => s.decrementUnread);

  useEffect(() => {
    if (!open) return;
    apiClient.get('/notifications').then((r) => {
      setNotifications(r.data);
    }).catch(() => undefined);
  }, [open]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return undefined;
    const opener = document.activeElement;
    closeRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      opener?.focus();
    };
  }, [open]);

  const openItem = (n) => {
    if (!n.readAt) markRead(n.id);
    const target = targetFor(n);
    if (!target) return;
    onClose();
    navigate(target);
  };

  const markAllRead = async () => {
    await apiClient.patch('/notifications/read-all').catch(() => undefined);
    setNotifications((prev) => prev.map((n) => ({ ...n, readAt: new Date().toISOString() })));
    setUnreadCount(0);
  };

  const markRead = async (id) => {
    await apiClient.patch(`/notifications/${id}/read`).catch(() => undefined);
    setNotifications((prev) => prev.map((n) => n.id === id ? { ...n, readAt: new Date().toISOString() } : n));
    decrementUnread();
  };

  const iconFor = (type) => {
    const icons = {
      forum_answer: '💬',
      signal_alert: '📊',
      price_alert: '🔔',
      trade_alert: '💹',
      news_alert: '📰',
      mentor_match: '🎓',
    };
    return icons[type] || '🔔';
  };

  const timeAgo = (date) => {
    const seconds = Math.floor((new Date() - new Date(date)) / 1000);
    if (seconds < 60) return `${seconds}s ago`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    return `${Math.floor(seconds / 86400)}d ago`;
  };

  return (
    <div className={`notif-panel ${open ? 'open' : ''}`} role="dialog" aria-label="Notifications">
      <div className="notif-panel-header">
        <strong>Notifications</strong>
        <div className="notif-panel-actions">
          <button type="button" className="notif-clear" onClick={markAllRead}>Mark all read</button>
          <button type="button" className="notif-close" ref={closeRef} onClick={onClose} aria-label="Close notifications">
            <X size={18} />
          </button>
        </div>
      </div>
      <div className="notif-list">
        {notifications.length === 0 ? (
          <div style={{ padding: '32px', textAlign: 'center', color: 'var(--text3)' }}>
            No notifications yet
          </div>
        ) : notifications.map((n) => {
          const Item = !n.readAt || targetFor(n) ? 'button' : 'div';
          return (
            <Item
              key={n.id}
              type={Item === 'button' ? 'button' : undefined}
              className={`notif-item ${!n.readAt ? 'unread' : ''}`}
              onClick={Item === 'button' ? () => openItem(n) : undefined}
            >
              <span className="notif-icon">{iconFor(n.type)}</span>
              <span className="notif-content">
                <span className="notif-text"><strong>{n.title}</strong> — {n.body}</span>
                <span className="notif-time">{timeAgo(n.createdAt)}</span>
              </span>
              {!n.readAt && <span className="notif-dot" />}
            </Item>
          );
        })}
      </div>
    </div>
  );
};

export default NotificationPanel;
