const Queue = require('bull');
const { getRedisUrl } = require('../utils/redisUrl');

const redisUrl = getRedisUrl();

const feedQueue = new Queue('feed-updates', redisUrl);
const leaderboardQueue = new Queue('leaderboard-updates', redisUrl);
const signalQueue = new Queue('signal-updates', redisUrl);
const notificationQueue = new Queue('notifications', redisUrl);

const setupJobs = async () => {
  // Drop every stored repeatable first, so a schedule removed from the code also leaves Redis.
  for (const queue of [feedQueue, leaderboardQueue, signalQueue, notificationQueue]) {
    const repeatable = await queue.getRepeatableJobs();
    await Promise.all(repeatable.map((j) => queue.removeRepeatableByKey(j.key)));
  }
  const daily = (cron) => ({ repeat: { cron, tz: 'Asia/Kolkata' } });

  // Price bars: at startup and once a day. The job id stops two instances queueing the startup run twice.
  // The signal refresh is queued by the worker after a successful sync.
  feedQueue.add({ type: 'sync_market' }, { jobId: 'market-sync', removeOnComplete: true, removeOnFail: true });
  feedQueue.add({ type: 'sync_market' }, daily('0 1 * * *'));

  // Leaderboard and Mentor badges: at startup (not awaited by the server) and every hour
  leaderboardQueue.add({}, { jobId: 'standings-startup', removeOnComplete: true, removeOnFail: true });
  leaderboardQueue.add({}, { repeat: { cron: '0 * * * *' } });

  // News for the market date: once a day + once shortly after startup
  feedQueue.add({ type: 'fetch_news' }, daily('15 1 * * *'));
  feedQueue.add({ type: 'fetch_news' }, { delay: 8000 });

  // Daily AI Stock Pick at 9 AM IST
  feedQueue.add({ type: 'daily_pick' }, daily('0 9 * * *'));

  console.log('Background jobs initialized.');
};

module.exports = {
  feedQueue,
  leaderboardQueue,
  signalQueue,
  notificationQueue,
  setupJobs,
};
