const express = require('express');
const router = express.Router();
const feedController = require('../controllers/feedController');
const { optionalAuth } = require('../middleware/auth');

router.get('/', optionalAuth, feedController.getFeed);
router.get('/news', feedController.getNews);
router.get('/signals', feedController.getSignalsTop);

module.exports = router;
