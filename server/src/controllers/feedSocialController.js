/** Reactions, comments and stock follows on the public feed. People appear only as pseudonyms. */
const prisma = require('../utils/prisma');
const logger = require('../utils/logger');
const { sanitizeFeedEvent, actorFor } = require('../utils/feedAnonymize');
const { DAY_MS } = require('../utils/marketClock');

const REACTIONS = ['agree', 'curious', 'cautious'];
const MAX_COMMENT_LENGTH = 500;
const COMMENT_PAGE = 20;
const TRENDING_DAYS = 7;

const handle = (name, message, fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    logger.error(`${name} error`, { error: error.message });
    res.status(500).json({ error: message });
  }
};

/** Counts per type for each event, and the viewer's own choice. */
async function reactionsFor(eventIds, viewerUserId) {
  const [counts, mine] = await Promise.all([
    prisma.feedReaction.groupBy({ by: ['eventId', 'type'], where: { eventId: { in: eventIds } }, _count: { _all: true } }),
    viewerUserId
      ? prisma.feedReaction.findMany({ where: { userId: viewerUserId, eventId: { in: eventIds } }, select: { eventId: true, type: true } })
      : [],
  ]);
  return (eventId) => ({
    reactions: Object.fromEntries(REACTIONS.map((type) => [
      type, counts.find((c) => c.eventId === eventId && c.type === type)?._count._all ?? 0,
    ])),
    myReaction: mine.find((m) => m.eventId === eventId)?.type ?? null,
  });
}

/** A cursor is "<time>_<id>"; null when it is not one. The year is limited to what the database takes. */
function parseCursor(value) {
  const [, time, id] = (typeof value === 'string' && !value.includes('\0')
    && /^([12]\d{3}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)_([^_]+)$/.exec(value)) || [];
  const at = new Date(time);
  return Number.isNaN(at.getTime()) ? null : { at, id };
}
exports.parseCursor = parseCursor;

async function followedTickers(userId) {
  const follows = await prisma.tickerFollow.findMany({ where: { userId }, select: { stock: { select: { displayTicker: true } } } });
  return follows.map((f) => f.stock.displayTicker);
}
exports.followedTickers = followedTickers;

/** A page of events with what the viewer needs for each, in a fixed number of queries. */
exports.withSocial = async (events, viewerUserId, tickers) => {
  const ids = events.map((e) => e.id);
  const [reactionsOf, comments, follows] = await Promise.all([
    reactionsFor(ids, viewerUserId),
    prisma.feedComment.groupBy({ by: ['eventId'], where: { eventId: { in: ids } }, _count: { _all: true } }),
    tickers ?? (viewerUserId ? followedTickers(viewerUserId) : []),
  ]);
  const followed = new Set(follows);
  return events.map((e) => ({
    ...sanitizeFeedEvent(e, viewerUserId),
    ...reactionsOf(e.id),
    commentCount: comments.find((c) => c.eventId === e.id)?._count._all ?? 0,
    following: followed.has(e.ticker),
  }));
};

/** True if the event is public; otherwise answers 404, the same as for one that does not exist. */
async function publicEvent(req, res) {
  const event = await prisma.feedEvent.findFirst({ where: { id: req.params.id, isPublic: true }, select: { id: true } });
  if (!event) res.status(404).json({ error: 'Post not found' });
  return Boolean(event);
}

const sendReactions = async (req, res) =>
  res.json((await reactionsFor([req.params.id], req.user.userId))(req.params.id));

exports.setReaction = handle('setReaction', 'Your reaction could not be saved', async (req, res) => {
  const type = req.body?.type;
  if (!REACTIONS.includes(type)) return res.status(400).json({ error: `type must be one of ${REACTIONS.join(', ')}` });
  if (!await publicEvent(req, res)) return;
  const own = { eventId: req.params.id, userId: req.user.userId };
  // Insert-or-skip, then update: two requests at once cannot collide on the unique pair.
  await prisma.feedReaction.createMany({ data: [{ ...own, type }], skipDuplicates: true });
  await prisma.feedReaction.updateMany({ where: own, data: { type } });
  await sendReactions(req, res);
});

exports.removeReaction = handle('removeReaction', 'Your reaction could not be removed', async (req, res) => {
  if (!await publicEvent(req, res)) return;
  await prisma.feedReaction.deleteMany({ where: { eventId: req.params.id, userId: req.user.userId } });
  await sendReactions(req, res);
});

const publicComment = (c, viewerUserId) => ({
  id: c.id, body: c.body, createdAt: c.createdAt, ...actorFor(c.userId, viewerUserId),
});

/** `after` is the `next` of the page before: "<time>_<comment id>". */
exports.getComments = handle('getComments', 'Failed to fetch comments', async (req, res) => {
  const { after } = req.query;
  let afterWhere = {};
  if (after !== undefined) {
    const cursor = parseCursor(after);
    if (!cursor) return res.status(400).json({ error: 'after is not valid' });
    const { at, id } = cursor;
    afterWhere = { OR: [{ createdAt: { gt: at } }, { createdAt: at, id: { gt: id } }] };
  }
  if (!await publicEvent(req, res)) return;
  const rows = await prisma.feedComment.findMany({
    where: { eventId: req.params.id, ...afterWhere },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: COMMENT_PAGE + 1,
  });
  const page = rows.slice(0, COMMENT_PAGE);
  const last = page[page.length - 1];
  res.json({
    comments: page.map((c) => publicComment(c, req.user?.userId)),
    next: rows.length > COMMENT_PAGE ? `${last.createdAt.toISOString()}_${last.id}` : null,
  });
});

exports.addComment = handle('addComment', 'Your comment could not be posted', async (req, res) => {
  const raw = req.body?.body;
  const body = typeof raw === 'string' ? raw.trim() : '';
  if (!body || body.length > MAX_COMMENT_LENGTH || body.includes('\0') || !body.isWellFormed()) {
    return res.status(400).json({ error: `A comment must be 1 to ${MAX_COMMENT_LENGTH} characters of text` });
  }
  if (!await publicEvent(req, res)) return;
  const comment = await prisma.feedComment.create({ data: { eventId: req.params.id, userId: req.user.userId, body } });
  res.status(201).json(publicComment(comment, req.user.userId));
});

exports.deleteComment = handle('deleteComment', 'Your comment could not be deleted', async (req, res) => {
  // Somebody else's comment answers like a missing one.
  const { count } = await prisma.feedComment.deleteMany({ where: { id: req.params.id, userId: req.user.userId } });
  if (!count) return res.status(404).json({ error: 'Comment not found' });
  res.json({ ok: true });
});

const setFollow = (follow) => handle('setFollow', 'Your follow could not be saved', async (req, res) => {
  const stock = await prisma.stock.findFirst({ where: { displayTicker: req.params.ticker }, select: { id: true } });
  if (!stock) return res.status(404).json({ error: 'Stock not found' });
  const own = { userId: req.user.userId, stockId: stock.id };
  if (follow) await prisma.tickerFollow.createMany({ data: [own], skipDuplicates: true });
  else await prisma.tickerFollow.deleteMany({ where: own });
  res.json({ ticker: req.params.ticker, following: follow });
});
exports.getFollows = handle('getFollows', 'Failed to fetch the stocks you follow', async (req, res) => {
  res.json(await followedTickers(req.user.userId));
});
exports.follow = setFollow(true);
exports.unfollow = setFollow(false);

/** Stocks by number of practice trades, counted by when each trade was really placed. */
exports.getTrending = handle('getTrending', 'Failed to fetch trending stocks', async (_req, res) => {
  const rows = await prisma.trade.groupBy({
    by: ['stockId'],
    where: { timestamp: { gte: new Date(Date.now() - TRENDING_DAYS * DAY_MS) } },
    _count: { stockId: true },
    orderBy: [{ _count: { stockId: 'desc' } }, { stockId: 'asc' }],
    take: 8,
  });
  const stocks = await prisma.stock.findMany({
    where: { id: { in: rows.map((r) => r.stockId) } },
    select: { id: true, ticker: true, displayTicker: true },
  });
  res.json(rows.map((r) => {
    const stock = stocks.find((s) => s.id === r.stockId);
    return { ticker: stock.ticker, displayTicker: stock.displayTicker, trades: r._count.stockId };
  }));
});
