const express = require('express');
const { MARKET_LAG_DAYS, marketDate, dayString } = require('../utils/marketClock');

const router = express.Router();

router.get('/', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ date: dayString(marketDate()), lagDays: MARKET_LAG_DAYS });
});

module.exports = router;
