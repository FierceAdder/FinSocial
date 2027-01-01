const prisma = require('../utils/prisma');
const logger = require('../utils/logger');
const aiLimiter = require('../middleware/aiLimiter');
const { genAiBaseUrl, internalPost } = require('../utils/serviceUrls');
const { LOUNGE_SLUG } = require('../utils/ensureTribeChannels');
const { MAX_LENGTH } = require('../utils/chatMessage');

const UNAVAILABLE = 'FinBot cannot answer right now. Please try again in a few minutes.';
const MAX_HISTORY = 6;
const MAX_POSTED = 4000;
const LOUNGE_WAIT_MS = Number(process.env.FINBOT_LOUNGE_WAIT_MS) || 2 * 60 * 1000;
const MAX_AUTO_PER_HOUR = 10;
const MENTION = /@finbot/i;
const BUSY = 'FinBot is still answering your last question. Please wait for that reply, then ask again.';

/** The only call to the AI service. Never rejects: on failure `reply` is null and `error` says so plainly. */
async function askFinbot({ message, history }) {
  const turns = (Array.isArray(history) ? history : [])
    .filter((h) => typeof h?.content === 'string' && h.content)
    .slice(-MAX_HISTORY)
    .map((h) => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.content.slice(0, MAX_LENGTH) }));
  try {
    const { data } = await internalPost(`${genAiBaseUrl()}/chat`, { message, history: turns }, { timeout: 45000 });
    if (typeof data?.reply === 'string' && data.reply.trim()) {
      return { reply: data.reply, source: data.source || 'gemini' };
    }
    logger.warn('FinBot: AI service sent no reply');
  } catch (error) {
    logger.error('FinBot: AI service call failed', { message: error.message, status: error.response?.status });
  }
  return { reply: null, source: 'unavailable', error: UNAVAILABLE };
}

/** A bot row keeps the asker's id (the column is required); no client is ever shown it. */
const asBotMessage = (m) => ({ ...m, isBot: true, userId: null, user: null });

async function postFinbotMessage(channelId, reply, askerId) {
  const content = reply.length > MAX_POSTED ? `${reply.slice(0, MAX_POSTED)}...` : reply;
  const saved = await prisma.chatMessage.create({ data: { channelId, userId: askerId, content, isBot: true } });
  global.io?.to(channelId).emit('receive_message', asBotMessage(saved));
  return saved;
}

const writing = new Map(); // channelId -> answers in progress
const isWriting = (channelId) => writing.has(channelId);

function setWriting(channelId, change) {
  const count = (writing.get(channelId) || 0) + change;
  if (count > 0) writing.set(channelId, count);
  else writing.delete(channelId);
  global.io?.to(channelId).emit('finbot:writing', { roomId: channelId, writing: count > 0 });
}

/** Private to the asker. */
function tell(userId, roomId, message) {
  global.io?.to(`user:${userId}`).emit('finbot:notice', { roomId, message });
}

const asking = new Set(); // users with an @finbot answer in progress

async function answerMention({ channelId, userId, content }) {
  if (asking.has(userId)) return tell(userId, channelId, BUSY);
  asking.add(userId);
  try {
    if (!(await aiLimiter.allow(userId))) return tell(userId, channelId, aiLimiter.MESSAGE);
    setWriting(channelId, 1);
    try {
      const message = content.replace(new RegExp(MENTION, 'gi'), '').trim() || content;
      const { reply, error } = await askFinbot({ message });
      if (!reply) return tell(userId, channelId, error);
      await postFinbotMessage(channelId, reply, userId);
    } catch (err) {
      logger.error('FinBot: could not post the reply', { error: err.message });
      tell(userId, channelId, UNAVAILABLE);
    } finally {
      setWriting(channelId, -1);
    }
  } finally {
    asking.delete(userId);
  }
}

// shortcut: waiting questions and the hourly count live in memory, so a restart drops them and each
// instance keeps its own; move to a Bull delayed job if core-api scales out or restarts often.
const waiting = new Map(); // askerId -> { channelId, timer }
let autoAnswers = []; // times of automatic answers in the last hour (only the Lounge has them)

async function answerLounge({ channelId, userId, content, timestamp }) {
  waiting.delete(userId);
  // Another person spoke, or the asker has since asked FinBot directly.
  const alreadyAnswered = () => prisma.chatMessage.count({
    where: {
      channelId,
      isBot: false,
      roundId: null,
      timestamp: { gte: timestamp },
      OR: [{ userId: { not: userId } }, { content: { contains: '@finbot', mode: 'insensitive' } }],
    },
  });
  if (await alreadyAnswered()) return;
  const now = Date.now();
  autoAnswers = autoAnswers.filter((t) => now - t < 60 * 60 * 1000);
  if (autoAnswers.length >= MAX_AUTO_PER_HOUR) return;
  // Held while the allowance is checked, and given back if the asker has none left.
  autoAnswers.push(now);
  if (!(await aiLimiter.allow(userId))) {
    autoAnswers.splice(autoAnswers.indexOf(now), 1);
    return;
  }
  const { reply } = await askFinbot({ message: content });
  // A person may have answered while the AI was working.
  if (reply && !(await alreadyAnswered())) await postFinbotMessage(channelId, reply, userId);
}

/** Call once for every message a person saved. */
async function onRoomMessage(message) {
  const { channelId, userId, content } = message;
  // Someone else spoke, so their neighbours' waiting questions are moot; this frees their slot.
  for (const [askerId, entry] of waiting) {
    if (askerId !== userId && entry.channelId === channelId) {
      clearTimeout(entry.timer);
      waiting.delete(askerId);
    }
  }
  if (MENTION.test(content)) {
    const own = waiting.get(userId);
    if (own?.channelId === channelId) {
      clearTimeout(own.timer);
      waiting.delete(userId);
    }
    return answerMention(message);
  }
  if (!content.endsWith('?')) return;
  const channel = await prisma.tribeChannel.findUnique({ where: { id: channelId } });
  if (channel?.slug !== LOUNGE_SLUG || waiting.has(userId)) return;
  const timer = setTimeout(() => {
    answerLounge(message).catch((err) => logger.error('FinBot: lounge answer failed', { error: err.message }));
  }, LOUNGE_WAIT_MS);
  waiting.set(userId, { channelId, timer });
}

module.exports = { askFinbot, postFinbotMessage, onRoomMessage, isWriting, asBotMessage };
