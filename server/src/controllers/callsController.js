const { z } = require('zod');
const prisma = require('../utils/prisma');
const { isDue, listCalls } = require('../services/callService');
const { marketDate, isStale } = require('../utils/marketClock');

const idSchema = z.uuid();
const callSchema = z.object({
  stockId: z.uuid({ error: 'Pick a stock' }),
  direction: z.enum(['BUY', 'SELL'], { error: 'direction must be BUY or SELL' }),
  reason: z.string({ error: 'Write a reason' })
    .trim()
    .min(20, 'The reason needs at least 20 characters')
    .max(500, 'The reason must be 500 characters or fewer')
    .refine((r) => !r.includes('\0'), 'The reason has a character that cannot be saved'),
});

const CLOSED = 'This call has its result, so backing is closed.';

exports.list = async (req, res) => {
  const stockId = idSchema.safeParse(req.query.stockId);
  if (req.query.stockId !== undefined && !stockId.success) return res.status(400).json({ error: 'Unknown stock' });
  res.json(await listCalls({ viewerId: req.user?.userId, stockId: stockId.data }));
};

exports.create = async (req, res) => {
  const parsed = callSchema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { stockId, direction, reason } = parsed.data;

  const stock = await prisma.stock.findUnique({ where: { id: stockId }, select: { id: true, displayTicker: true } });
  if (!stock) return res.status(404).json({ error: 'Stock not found' });
  // The date and price are the server's: the newest bar a user can see.
  const bar = await prisma.stockHistory.findFirst({
    where: { stockId, date: { lte: marketDate() } }, orderBy: { date: 'desc' },
  });
  if (!bar || isStale(bar.date)) {
    return res.status(400).json({ error: `${stock.displayTicker} has no recent price, so a call cannot be made on it.` });
  }

  try {
    const call = await prisma.communityCall.create({
      data: { userId: req.user.userId, stockId, direction, reason, barDate: bar.date, entryPrice: bar.close },
    });
    res.status(201).json({ id: call.id });
  } catch (error) {
    // The partial unique index decides between two calls at the same moment.
    if (error.code === 'P2002') {
      return res.status(409).json({ error: 'You already have an open call on this stock. You can post another once it has its result.' });
    }
    throw error;
  }
};

/** PUT turns backing on and DELETE turns it off; repeating either changes nothing. */
exports.back = async (req, res) => {
  const { id } = req.params;
  const userId = req.user.userId;
  const call = idSchema.safeParse(id).success && await prisma.communityCall.findUnique({
    where: { id }, select: { userId: true, stockId: true, barDate: true, status: true },
  });
  if (!call) return res.status(404).json({ error: 'Call not found' });
  if (call.userId === userId) return res.status(403).json({ error: 'You cannot back your own call.' });
  if (call.status !== 'open' || await isDue(call)) return res.status(409).json({ error: CLOSED });

  const backed = req.method === 'PUT';
  const backers = await prisma.$transaction(async (tx) => {
    // Locks the row while it is still open, so the scoring job waits and the count cannot change after it.
    const { count } = await tx.communityCall.updateMany({ where: { id, status: 'open' }, data: { status: 'open' } });
    if (!count) return null;
    if (backed) await tx.callBacking.createMany({ data: [{ callId: id, userId }], skipDuplicates: true });
    else await tx.callBacking.deleteMany({ where: { callId: id, userId } });
    return tx.callBacking.count({ where: { callId: id } });
  });
  if (backers === null) return res.status(409).json({ error: CLOSED });
  res.json({ backed, backers });
};
