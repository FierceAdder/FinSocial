const prisma = require('../utils/prisma');
const logger = require('../utils/logger');
const { PERIOD_DAYS, BOARD_SIZE } = require('../services/standings');

exports.getLeaderboard = async (req, res) => {
  try {
    const period = req.query.period || 'weekly';
    if (!Object.keys(PERIOD_DAYS).includes(period)) {
      return res.status(400).json({ error: 'period must be weekly, monthly, or alltime' });
    }

    const snapshots = await prisma.leaderboardSnapshot.findMany({
      where: { period, calls: { not: null } }, // rows from the old return-based board have none
      include: {
        user: {
          select: {
            id: true,
            username: true,
            firstName: true,
            lastName: true,
            avatarUrl: true,
            isVerified: true,
            verifiedReason: true,
          },
        },
      },
      orderBy: { rank: 'asc' },
      take: BOARD_SIZE,
    });

    res.json(snapshots);
  } catch (error) {
    logger.error('getLeaderboard error', { error: error.message });
    res.status(500).json({ error: 'Failed to fetch leaderboard' });
  }
};
