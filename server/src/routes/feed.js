const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const feedController = require('../controllers/feedController');
const social = require('../controllers/feedSocialController');
const { requireAuth, optionalAuth } = require('../middleware/auth');

const commentLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  keyGenerator: (req) => req.user.userId,
  message: { error: 'You are commenting too fast. Wait a minute and try again.' },
});

// The database refuses a NUL character, which would read as a server fault.
for (const name of ['id', 'ticker']) {
  router.param(name, (req, res, next, value) => (value.includes('\0') ? res.status(404).json({ error: 'Not found' }) : next()));
}

router.get('/', optionalAuth, feedController.getFeed);
router.get('/news', feedController.getNews);
router.get('/signals', feedController.getSignalsTop);
router.get('/trending', social.getTrending);

router.get('/follow', requireAuth, social.getFollows);
router.put('/follow/:ticker', requireAuth, social.follow);
router.delete('/follow/:ticker', requireAuth, social.unfollow);
router.delete('/comments/:id', requireAuth, social.deleteComment);
router.put('/:id/reaction', requireAuth, social.setReaction);
router.delete('/:id/reaction', requireAuth, social.removeReaction);
router.get('/:id/comments', optionalAuth, social.getComments);
router.post('/:id/comments', requireAuth, commentLimiter, social.addComment);

module.exports = router;
