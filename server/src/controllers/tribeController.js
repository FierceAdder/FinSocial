const prisma = require('../utils/prisma');
const logger = require('../utils/logger');
const { ensureTribeChannelsIfNeeded } = require('../utils/ensureTribeChannels');

const { askFinbot, asBotMessage } = require('../services/finbotService');
const { MAX_LENGTH } = require('../utils/chatMessage');
const { createRound, crowdFor } = require('../services/roundService');

const USER_ROUNDS_PER_HOUR = 3;
const ROOM_ROUNDS_PER_HOUR = 6;
const ROUND_GAP_MS = 3 * 60 * 1000;
const MAX_REASONS = 50;

exports.getChannels = async (req, res) => {
  try {
    await ensureTribeChannelsIfNeeded();
    const channels = await prisma.tribeChannel.findMany({
      orderBy: { name: 'asc' },
      include: {
        _count: { select: { messages: true } }
      }
    });
    res.json(channels);
  } catch (error) {
    logger.error('getChannels error', { error: error.message });
    res.status(500).json({ error: 'Failed to fetch channels' });
  }
};

exports.getMessages = async (req, res) => {
  try {
    const { channelId } = req.params;
    const messages = await prisma.chatMessage.findMany({
      where: { channelId },
      include: {
        user: { select: { id: true, username: true, firstName: true, lastName: true, avatarUrl: true, isVerified: true } },
        poll: true,
      },
      orderBy: { timestamp: 'desc' },
      take: 200,
    });
    res.json(messages.reverse().map((m) => (m.isBot ? asBotMessage(m) : m)));
  } catch (error) {
    logger.error('getMessages error', { error: error.message });
    res.status(500).json({ error: 'Failed to fetch messages' });
  }
};

exports.createPoll = async (req, res) => {
  try {
    const { channelId } = req.params;
    const { question, options, endsAt } = req.body;
    const userId = req.user.userId;

    if (!question || !Array.isArray(options) || options.length < 2) {
      return res.status(400).json({ error: 'Poll needs a question and at least 2 options' });
    }

    const poll = await prisma.tribePoll.create({
      data: {
        channelId,
        question,
        options,
        votes: {},
        createdBy: userId,
        endsAt: endsAt ? new Date(endsAt) : null,
      }
    });

    // Announce poll in channel
    const botMsg = await prisma.chatMessage.create({
      data: {
        channelId,
        userId,
        pollId: poll.id,
        content: `📊 Poll: ${question}`,
        isBot: false,
      },
      include: {
        user: { select: { id: true, username: true, firstName: true, lastName: true, avatarUrl: true, isVerified: true } },
        poll: true,
      },
    });

    if (global.io) {
      global.io.to(channelId).emit('tribe:poll', { poll, message: botMsg });
    }

    res.status(201).json({ poll, announcement: botMsg });
  } catch (error) {
    logger.error('createPoll error', { error: error.message });
    res.status(500).json({ error: 'Failed to create poll' });
  }
};

exports.votePoll = async (req, res) => {
  try {
    const { pollId } = req.params;
    const { option } = req.body;
    const userId = req.user.userId;

    const poll = await prisma.tribePoll.findUnique({ where: { id: pollId } });
    if (!poll) return res.status(404).json({ error: 'Poll not found' });
    if (!poll.options.includes(option)) return res.status(400).json({ error: 'Invalid option' });

    const prev =
      poll.votes && typeof poll.votes === 'object' && !Array.isArray(poll.votes) ? poll.votes : {};
    const votes = { ...prev, [userId]: option };

    const updated = await prisma.tribePoll.update({
      where: { id: pollId },
      data: { votes }
    });

    // Compute results
    const results = {};
    for (const opt of poll.options) results[opt] = 0;
    for (const v of Object.values(votes)) results[v] = (results[v] || 0) + 1;

    if (global.io) {
      global.io.to(poll.channelId).emit('tribe:poll_update', { pollId, results });
    }

    res.json({ results, totalVotes: Object.keys(votes).length });
  } catch (error) {
    logger.error('votePoll error', { error: error.message });
    res.status(500).json({ error: 'Failed to vote on poll' });
  }
};

exports.getPolls = async (req, res) => {
  try {
    const { channelId } = req.params;
    const polls = await prisma.tribePoll.findMany({
      where: { channelId },
      orderBy: { createdAt: 'desc' },
      take: 5,
    });
    res.json(polls);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch polls' });
  }
};

/** Why this person may not start a round in this room now, or null. */
async function roundRefusal(channelId, userId) {
  const now = Date.now();
  const recent = { roundId: { not: null }, timestamp: { gte: new Date(now - 60 * 60 * 1000) } };
  if (await prisma.chatMessage.findFirst({
    where: { channelId, roundId: { not: null }, timestamp: { gt: new Date(now - ROUND_GAP_MS) } },
    select: { id: true },
  })) return 'A round was started here a few minutes ago. Play that one, or try again shortly.';
  if (await prisma.chatMessage.count({ where: { ...recent, userId } }) >= USER_ROUNDS_PER_HOUR) {
    return `You have started ${USER_ROUNDS_PER_HOUR} rounds in the last hour. Please try again later.`;
  }
  if (await prisma.chatMessage.count({ where: { ...recent, channelId } }) >= ROOM_ROUNDS_PER_HOUR) {
    return 'This room has had plenty of rounds in the last hour. Please try again later.';
  }
  return null;
}

async function postRound(req, res) {
  try {
    const { channelId } = req.params;
    const { userId } = req.user;
    const [channel, me] = await Promise.all([
      prisma.tribeChannel.findUnique({ where: { id: channelId }, select: { id: true } }),
      prisma.user.findUnique({ where: { id: userId }, select: { pendingRoundId: true } }),
    ]);
    if (!me) return res.status(401).json({ error: 'Unauthorized: Invalid token' });
    if (!channel) return res.status(404).json({ error: 'Room not found' });
    const refusal = await roundRefusal(channelId, userId);
    if (refusal) return res.status(429).json({ error: refusal });

    // A new chart first, so the room plays it together. The starter's pending round is left alone.
    const round = await createRound(userId) || await prisma.replayRound.findFirst({
      where: { id: { not: me.pendingRoundId ?? '' }, calls: { none: { userId } }, messages: { none: { channelId } } },
      orderBy: { createdAt: 'desc' },
    });
    if (!round) return res.status(503).json({ error: 'No practice round is available right now. Please try again later.' });

    const message = await prisma.chatMessage.create({
      data: { channelId, userId, roundId: round.id, content: 'Started a Blind Replay round' },
      include: {
        user: { select: { id: true, username: true, firstName: true, lastName: true, avatarUrl: true, isVerified: true } },
      },
    });
    global.io?.to(channelId).emit('receive_message', message);
    res.status(201).json({ message });
  } catch (error) {
    logger.error('startRound error', { error: error.message });
    res.status(500).json({ error: 'Failed to start a round' });
  }
}

// shortcut: one start at a time, so two clicks cannot both pass the limits. This holds for a single
// server instance; use a database lock if core-api scales out.
let starting = Promise.resolve();
exports.startRound = (req, res) => {
  starting = starting.then(() => postRound(req, res));
  return starting;
};

/** The split and reasons of the calls made from this room's card, for someone who has called. */
exports.getRoundCalls = async (req, res) => {
  try {
    const { channelId, roundId } = req.params;
    const posted = await prisma.chatMessage.findFirst({ where: { channelId, roundId }, select: { id: true } });
    if (!posted) return res.status(404).json({ error: 'That round was not started in this room.' });
    const mine = await prisma.roundCall.findUnique({
      where: { roundId_userId: { roundId, userId: req.user.userId } },
    });
    if (!mine) return res.status(403).json({ error: 'Make your call first to see what the room said.' });

    const [split, rows] = await Promise.all([
      crowdFor(roundId, channelId),
      prisma.roundCall.findMany({
        where: { roundId, channelId, reason: { not: null } },
        orderBy: { createdAt: 'desc' },
        take: MAX_REASONS,
        select: {
          id: true, userId: true, direction: true, reason: true,
          user: { select: { firstName: true, lastName: true, isVerified: true } },
        },
      }),
    ]);
    res.set('Cache-Control', 'no-store').json({
      ...split,
      countsMine: mine.channelId === channelId,
      reasons: rows.reverse().map(({ userId, ...call }) => ({ ...call, isMe: userId === req.user.userId })),
    });
  } catch (error) {
    logger.error('getRoundCalls error', { error: error.message });
    res.status(500).json({ error: 'Failed to fetch the room\'s calls' });
  }
};

exports.finbotReply = async (req, res) => {
  const { message, history } = req.body || {};
  const trimmed = typeof message === 'string' ? message.trim() : '';
  if (!trimmed) return res.status(400).json({ error: 'Please enter a message for FinBot.' });
  if (trimmed.length > MAX_LENGTH) {
    return res.status(400).json({ error: `Please keep your message to ${MAX_LENGTH} characters or fewer.` });
  }

  const { reply, source, error } = await askFinbot({ message: trimmed, history });
  if (!reply) return res.status(503).json({ error });
  res.json({ reply, source });
};
