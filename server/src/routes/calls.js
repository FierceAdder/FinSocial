const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const calls = require('../controllers/callsController');
const { requireAuth, optionalAuth } = require('../middleware/auth');

// Per signed-in user, so it is mounted after requireAuth.
const writeLimiter = rateLimit({
  windowMs: 60 * 1000, max: 30, keyGenerator: (req) => req.user.userId, message: { error: 'Too many requests. Please wait a minute.' },
});

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/', optionalAuth, calls.list);
router.post('/', requireAuth, writeLimiter, calls.create);
router.put('/:id/back', requireAuth, writeLimiter, calls.back);
router.delete('/:id/back', requireAuth, writeLimiter, calls.back);

module.exports = router;
