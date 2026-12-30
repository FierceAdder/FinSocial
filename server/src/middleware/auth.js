const jwt = require('jsonwebtoken');
const prisma = require('../utils/prisma');
const logger = require('../utils/logger');

const HOUR_MS = 60 * 60 * 1000;
const MAX_REMEMBERED = 10_000;
const recentlySeen = new Map(); // userId -> time of the last write attempt

// Fire and forget: at most one write per user per hour, never delaying or failing the request.
function touchLastSeen(userId) {
  const now = Date.now();
  if (!userId || now - recentlySeen.get(userId) < HOUR_MS) return;
  recentlySeen.delete(userId); // re-insert so the oldest entry is always first
  if (recentlySeen.size >= MAX_REMEMBERED) recentlySeen.delete(recentlySeen.keys().next().value);
  recentlySeen.set(userId, now);
  Promise.resolve()
    .then(() => prisma.user.updateMany({
      where: { id: userId, OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: new Date(now - HOUR_MS) } }] },
      data: { lastSeenAt: new Date(now) },
    }))
    .catch((err) => logger.warn('lastSeenAt update failed', { error: err.message }));
}

exports.requireAuth = (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: No token provided' });
  }

  const token = authHeader.split(' ')[1];

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    req.user = payload;
    touchLastSeen(payload.userId);
    next();
  } catch (error) {
    return res.status(401).json({ error: 'Unauthorized: Invalid token' });
  }
};

exports.optionalAuth = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return next();
  const token = authHeader.split(' ')[1];
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    req.user = payload;
    touchLastSeen(payload.userId);
  } catch (_) {}
  next();
};
