/** Leaderboard and Mentor badges, both from Blind Replay calls. */
const prisma = require('../utils/prisma');
const logger = require('../utils/logger');
const { scoreCalls } = require('./roundService');
const { DAY_MS } = require('../utils/marketClock');

const PERIOD_DAYS = { weekly: 7, monthly: 30, alltime: null };
const BOARD_SIZE = 10;
const MENTOR_CALLS = 100;
const LOCK = 130013; // any fixed number: one standings run writes at a time

/** Scored players only (20 or more calls), best first: by the low end of the range, then by calls. */
const rankPlayers = (rows) => rows
  .filter((r) => r.low !== null)
  .sort((a, b) => b.low - a.low || b.n - a.n || String(a.userId).localeCompare(String(b.userId)));

const isMentor = ({ n, low, baseline }) => n >= MENTOR_CALLS && low > baseline;

/** Every player's score over calls made since `since`, from counts grouped in the database. */
async function scoresSince(db, since) {
  // createdAt is stored as UTC without a zone, so compare it as that.
  const groups = await db.$queryRaw`
    SELECT c."userId", r.outcome, c.correct, count(*)::int AS n
    FROM "RoundCall" c JOIN "ReplayRound" r ON r.id = c."roundId"
    WHERE c."createdAt" >= ${since.toISOString()}::timestamp
    GROUP BY c."userId", r.outcome, c.correct`;
  const byUser = new Map();
  for (const g of groups) {
    if (!byUser.has(g.userId)) byUser.set(g.userId, []);
    byUser.get(g.userId).push(g);
  }
  // scoreCalls takes one row per call: repeat each group's row (references, one player at a time).
  return [...byUser].map(([userId, mine]) => ({
    userId,
    ...scoreCalls(mine.flatMap((g) => Array(g.n).fill(g))),
  }));
}

/** One player's all-time score. */
async function scoreFor(userId) {
  const calls = await prisma.roundCall.findMany({
    where: { userId },
    select: { correct: true, round: { select: { outcome: true } } },
  });
  return scoreCalls(calls.map((c) => ({ correct: c.correct, outcome: c.round.outcome })));
}

/** The same, as shown to others: below the scoring line only the number of calls is given. */
async function recordFor(userId) {
  const score = await scoreFor(userId);
  return score.hitRate === null ? { n: score.n } : score;
}

const percent = (v) => `${Math.round(v * 100)}%`;

const mentorReason = ({ n, hitRate, baseline }) =>
  `${percent(hitRate)} right over ${n} Blind Replay calls (always giving the most common answer: ${percent(baseline)})`;

/** Grants the badge to those who earn it now and takes it from everyone else. */
async function updateBadges(db, scores) {
  const mentors = scores.filter(isMentor);
  await db.user.updateMany({
    where: {
      id: { notIn: mentors.map((m) => m.userId) },
      OR: [{ isVerified: true }, { verifiedReason: { not: null } }],
    },
    data: { isVerified: false, verifiedReason: null },
  });
  for (const m of mentors) {
    await db.user.update({ where: { id: m.userId }, data: { isVerified: true, verifiedReason: mentorReason(m) } });
  }
}

/** Recomputes every period's board and the badges, all or nothing. */
async function updateStandings(now = new Date()) {
  await prisma.$transaction(async (tx) => {
    // Held until commit, so an overlapping run waits and then replaces this one's rows.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK})`;
    for (const [period, days] of Object.entries(PERIOD_DAYS)) {
      const scores = await scoresSince(tx, new Date(days ? now.getTime() - days * DAY_MS : 0));
      const rows = rankPlayers(scores).slice(0, BOARD_SIZE).map((s, i) => ({
        userId: s.userId,
        period,
        rank: i + 1,
        calls: s.n,
        correct: s.correct,
        hitRate: s.hitRate,
        baseline: s.baseline,
        low: s.low,
        computedAt: now,
      }));
      await tx.leaderboardSnapshot.deleteMany({ where: { period } });
      await tx.leaderboardSnapshot.createMany({ data: rows });
      if (!days) await updateBadges(tx, scores);
      logger.info('[Worker] Leaderboard updated', { period, ranked: rows.length });
    }
  }, { maxWait: 10000, timeout: 60000 });
}

module.exports = { PERIOD_DAYS, BOARD_SIZE, rankPlayers, isMentor, scoreFor, recordFor, updateStandings };
