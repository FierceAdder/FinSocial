const express = require('express');
const router = express.Router();
const rounds = require('../controllers/roundsController');
const { requireAuth } = require('../middleware/auth');

// Calls are limited by the app's general /api/ limiter: one call per round per user is enforced
// by the database, and a new round is only made once the last one has been called.
router.use(requireAuth, (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/next', rounds.next);
router.get('/me', rounds.me); // before /:id
router.get('/:id', rounds.get);
router.post('/:id/call', rounds.call);

module.exports = router;
