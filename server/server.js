require('dotenv').config();
const { loadEnv } = require('./src/utils/env');
loadEnv();

const app = require('./src/app');
const http = require('http');
const setupSocket = require('./src/socket');

const { setupJobs } = require('./src/jobs/index');
const { startWorkers, syncAndQueueSignals } = require('./src/jobs/workers');
const { repriceFromStored } = require('./src/services/marketSync');
const logger = require('./src/utils/logger');

const PORT = process.env.PORT || 5000;

const server = http.createServer(app);
const io = setupSocket(server);

// Expose io globally so controllers and workers can emit events
global.io = io;

const { ensureTribeChannelsIfNeeded } = require('./src/utils/ensureTribeChannels');

async function start() {
  // A database from before the lag holds live prices, so reprice it before anything can read or trade.
  try {
    await repriceFromStored();
  } catch (err) {
    logger.error('Server not started: stored prices could not be limited to the market date', { error: err.message });
    process.exit(1);
    return;
  }

  setupJobs().catch((err) => logger.error('Failed to setup background jobs', { error: err.message }));
  startWorkers();

  try {
    await ensureTribeChannelsIfNeeded();
  } catch (err) {
    logger.warn('Could not ensure tribe channels at startup', { error: err.message });
  }
  server.listen(PORT, () => {
    logger.info(`Core API Server running on port ${PORT}`, { env: process.env.NODE_ENV });
  });

  // Not awaited: the app serves stored data while this runs, or if it fails.
  syncAndQueueSignals().catch((err) => logger.error('Market sync failed', { error: err.message }));
}

start();

