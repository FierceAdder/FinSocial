const express = require('express');
const router = express.Router();
const tribeController = require('../controllers/tribeController');
const { requireAuth } = require('../middleware/auth');
const aiLimiter = require('../middleware/aiLimiter');

router.get('/channels', requireAuth, tribeController.getChannels);
router.get('/channels/:channelId/messages', requireAuth, tribeController.getMessages);
router.get('/channels/:channelId/polls', requireAuth, tribeController.getPolls);
router.post('/channels/:channelId/polls', requireAuth, tribeController.createPoll);
router.post('/channels/:channelId/rounds', requireAuth, tribeController.startRound);
router.get('/channels/:channelId/rounds/:roundId/calls', requireAuth, tribeController.getRoundCalls);
router.post('/polls/:pollId/vote', requireAuth, tribeController.votePoll);
router.post('/finbot', requireAuth, aiLimiter, tribeController.finbotReply);

module.exports = router;
