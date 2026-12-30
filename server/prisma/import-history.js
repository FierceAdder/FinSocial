/**
 * Fetch the whole price history again, up to the market date, and reprice every stock.
 * Run: npm run import-history
 */
require('dotenv').config();
const { syncMarket } = require('../src/services/marketSync');
const prisma = require('../src/utils/prisma');

syncMarket({ full: true })
  .then(async (result) => {
    console.log(result);
    await prisma.$disconnect();
    process.exit(result.priced ? 0 : 1); // the alert queue would keep the process open
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
