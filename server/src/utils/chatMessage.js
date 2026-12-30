const MAX_LENGTH = 2000;
const WINDOW_MS = 10_000;
const MAX_PER_WINDOW = 10;

function parseChatMessage(data) {
  // `message` is the older field name for `content`.
  const roomId = data?.roomId;
  const raw = data?.content || data?.message;
  if (typeof roomId !== 'string' || !roomId || typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text || text.length > MAX_LENGTH) return null;
  return { roomId, text };
}

// shortcut: in memory, so the limit holds for one server instance only; move to Redis before running two.
const recent = new Map(); // userId -> send times inside the window
let sweptAt = 0;

function allowSend(userId, now = Date.now()) {
  if (now - sweptAt >= WINDOW_MS) {
    for (const [id, times] of recent) {
      if (now - times.at(-1) >= WINDOW_MS) recent.delete(id);
    }
    sweptAt = now;
  }
  const times = (recent.get(userId) || []).filter((t) => now - t < WINDOW_MS);
  const allowed = times.length < MAX_PER_WINDOW;
  if (allowed) times.push(now);
  recent.set(userId, times);
  return allowed;
}

module.exports = { parseChatMessage, allowSend, MAX_LENGTH };
