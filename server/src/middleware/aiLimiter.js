const rateLimit = require('express-rate-limit');

// One shared counter for every route that spends AI quota. Mount after requireAuth.
// shortcut: counts are in memory, so per instance and reset on restart; use a Redis store if core-api scales out.
module.exports = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  keyGenerator: (req) => req.user.userId,
  message: { error: 'You have used all 20 AI requests for this hour. Please try again later.' },
});
