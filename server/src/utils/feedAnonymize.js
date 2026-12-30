const crypto = require('crypto');

/** Stable pseudonym from user id — no real names in public feed. */
function pseudonymForUser(userId) {
  if (!userId) {
    return { label: 'Community member', initials: '?' };
  }
  // Keyed, because user ids are public elsewhere and a plain hash of one can be recomputed by anyone.
  const short = crypto.createHmac('sha256', process.env.JWT_SECRET)
    .update(`feed-pseudonym:${userId}`).digest('hex').slice(0, 6).toUpperCase();
  return { label: `Trader #${short}`, initials: 'T' };
}

/**
 * Strip PII from a feed row for API / sockets.
 * @param {object} event - Prisma FeedEvent (may include user relation)
 * @param {string|null} viewerUserId - Authenticated viewer; own trades show as "You"
 */
function sanitizeFeedEvent(event, viewerUserId = null) {
  const isOwn = Boolean(viewerUserId && event.userId === viewerUserId);
  const actor = isOwn
    ? { label: 'You', initials: 'Y' }
    : pseudonymForUser(event.userId);

  return {
    id: event.id,
    type: event.type,
    payload: event.payload,
    createdAt: event.createdAt,
    actor,
    isOwn,
  };
}

module.exports = { sanitizeFeedEvent, pseudonymForUser };
