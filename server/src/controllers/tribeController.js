const prisma = require('../utils/prisma');
const logger = require('../utils/logger');
const { ensureTribeChannelsIfNeeded } = require('../utils/ensureTribeChannels');

const { askFinbot, asBotMessage } = require('../services/finbotService');
const { MAX_LENGTH } = require('../utils/chatMessage');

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
