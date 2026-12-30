const { z } = require('zod');
const prisma = require('../utils/prisma');
const { nextRound, publicRound, reveal } = require('../services/roundService');
const { scoreFor } = require('../services/standings');

const idSchema = z.uuid();
const callSchema = z.object({
  direction: z.enum(['UP', 'FLAT', 'DOWN'], { error: 'direction must be UP, FLAT or DOWN' }),
  reason: z.string({ error: 'reason must be text' })
    .trim()
    .max(280, 'reason must be 280 characters or fewer')
    .refine((r) => !r.includes('\0') && r.isWellFormed(), 'reason has a character that cannot be saved')
    .nullish()
    .transform((r) => r || null),
  channelId: z.uuid({ error: 'channelId is not a room id' }).optional(), // sent by a Tribe room's card
});

const notFound = (res) => res.status(404).json({ error: 'Round not found' });

/** The round with its stock, or null for an unknown or malformed id. */
const findRound = async (id) => idSchema.safeParse(id).success
  ? prisma.replayRound.findUnique({
    where: { id },
    include: { stock: { select: { ticker: true, name: true, sector: true } } },
  })
  : null;

exports.next = async (req, res) => {
  const userId = req.user.userId;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { pendingRoundId: true } });
  if (!user) return res.status(401).json({ error: 'Unauthorized: Invalid token' });
  const round = await nextRound(userId, user.pendingRoundId);
  if (!round) return res.status(503).json({ error: 'No practice round is available right now. Please try again later.' });
  res.json(publicRound(round));
};

exports.get = async (req, res) => {
  const round = await findRound(req.params.id);
  if (!round) return notFound(res);
  const mine = await prisma.roundCall.findUnique({
    where: { roundId_userId: { roundId: round.id, userId: req.user.userId } },
  });
  if (!mine) return res.json(publicRound(round));
  res.json({ ...publicRound(round), reveal: await reveal(round, mine), reason: mine.reason });
};

exports.call = async (req, res) => {
  const parsed = callSchema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const user = await prisma.user.findUnique({ where: { id: req.user.userId }, select: { id: true } });
  if (!user) return res.status(401).json({ error: 'Unauthorized: Invalid token' });
  const round = await findRound(req.params.id);
  if (!round) return notFound(res);

  const { direction, reason, channelId } = parsed.data;
  // Counts towards a room only when that room really has this round.
  const fromRoom = channelId
    && await prisma.chatMessage.findFirst({ where: { channelId, roundId: round.id }, select: { id: true } });
  let mine;
  try {
    mine = await prisma.roundCall.create({
      data: {
        roundId: round.id, userId: req.user.userId, direction, reason, correct: direction === round.outcome,
        ...(fromRoom && { channelId }),
      },
    });
  } catch (error) {
    // The unique index decides between two calls at the same moment.
    if (error.code === 'P2002') return res.status(409).json({ error: 'You have already called this round.' });
    throw error;
  }
  // No direction, name or reason: people who have not called are listening too.
  if (fromRoom) global.io?.to(channelId).emit('tribe:round_call', { roundId: round.id });
  res.json(await reveal(round, mine));
};

exports.me = async (req, res) => {
  res.json(await scoreFor(req.user.userId));
};
