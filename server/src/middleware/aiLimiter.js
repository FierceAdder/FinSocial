const { rateLimit, MemoryStore } = require('express-rate-limit');

const MAX = 20;
const MESSAGE = 'You have used all 20 AI requests for this hour. Please try again later.';
const store = new MemoryStore();

// One shared counter for everything that spends AI quota: HTTP routes (mount after requireAuth)
// and FinBot in the rooms (call allow).
// shortcut: counts are in memory, so per instance and reset on restart; use a Redis store if core-api scales out.
const aiLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: MAX,
  store,
  keyGenerator: (req) => req.user.userId,
  message: { error: MESSAGE },
});

aiLimiter.allow = async (userId) => (await store.increment(userId)).totalHits <= MAX;
aiLimiter.MESSAGE = MESSAGE;

module.exports = aiLimiter;
