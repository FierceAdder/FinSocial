const crypto = require('crypto');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const prisma = require('../utils/prisma');
const logger = require('../utils/logger');
const { LOUNGE_SLUG } = require('../utils/ensureTribeChannels');

const email = z.string('Email is required').trim().email('Invalid email address').max(255);

const registerSchema = z.object({
  email,
  password: z.string('Password is required').min(8, 'Password must be at least 8 characters').max(128),
  firstName: z.string('First name is required').trim().min(1, 'First name is required').max(100),
  lastName: z.string('Last name is required').trim().min(1, 'Last name is required').max(100),
  experienceLevel: z.enum(['beginner', 'intermediate', 'advanced']).optional().default('beginner'),
});

const loginSchema = z.object({
  email,
  password: z.string('Password is required').min(1, 'Password is required'),
});

const USER_SELECT = {
  id: true,
  email: true,
  username: true,
  firstName: true,
  lastName: true,
  experienceLevel: true,
  virtualBalance: true,
  isVerified: true,
  bio: true,
  avatarUrl: true,
  createdAt: true,
};

const EMAIL_TAKEN = { error: 'Email already exists', field: 'email' };

// Ignores case so accounts stored with capitals still match; the exact spelling wins if two differ only in case.
// Raw SQL because Prisma's insensitive filter is ILIKE, where "_" in an address is a wildcard.
async function findUserIdByEmail(typed) {
  const rows = await prisma.$queryRaw`
    SELECT id FROM "User" WHERE lower(email) = ${typed.toLowerCase()}
    ORDER BY (email = ${typed}) DESC LIMIT 1`;
  return rows[0]?.id;
}

function newUsername(firstName) {
  const name = firstName.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'trader';
  const suffix = crypto.randomInt(36 ** 6).toString(36).padStart(6, '0');
  return `${name}_${suffix}`;
}

async function createUser(data) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await prisma.user.create({
        data: { ...data, username: newUsername(data.firstName) },
        select: USER_SELECT,
      });
    } catch (error) {
      if (attempt === 3 || error.code !== 'P2002' || !error.meta?.target?.includes('username')) throw error;
    }
  }
}

exports.register = async (req, res) => {
  try {
    const parsed = registerSchema.safeParse(req.body || {});
    if (!parsed.success) {
      const firstError = parsed.error.issues[0];
      return res.status(400).json({ error: firstError.message, field: firstError.path[0] });
    }
    const { email: typed, password, firstName, lastName, experienceLevel } = parsed.data;

    if (await findUserIdByEmail(typed)) {
      return res.status(400).json(EMAIL_TAKEN);
    }

    const user = await createUser({
      email: typed.toLowerCase(),
      passwordHash: await bcrypt.hash(password, 10),
      firstName,
      lastName,
      experienceLevel,
      virtualBalance: 1000000,
    });

    const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET, { expiresIn: '7d' });

    res.status(201).json({ token, user });
  } catch (error) {
    // Two signups with one email can both pass the check above.
    if (error.code === 'P2002' && error.meta?.target?.includes('email')) {
      return res.status(400).json(EMAIL_TAKEN);
    }
    logger.error('Registration error', { error: error.message });
    res.status(500).json({ error: 'Registration failed' });
  }
};

exports.login = async (req, res) => {
  try {
    const parsed = loginSchema.safeParse(req.body || {});
    if (!parsed.success) {
      const firstError = parsed.error.issues[0];
      return res.status(400).json({ error: firstError.message, field: firstError.path[0] });
    }
    const { email: typed, password } = parsed.data;

    const id = await findUserIdByEmail(typed);
    const found = id && await prisma.user.findUnique({
      where: { id },
      select: { ...USER_SELECT, passwordHash: true },
    });
    if (!found) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    const { passwordHash, ...user } = found;

    const isMatch = await bcrypt.compare(password, passwordHash);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET, { expiresIn: '7d' });

    res.json({ token, user });
  } catch (error) {
    logger.error('Login error', { error: error.message });
    res.status(500).json({ error: 'Login failed' });
  }
};

exports.getMe = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.userId },
      select: USER_SELECT,
    });
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json(user);
  } catch (error) {
    logger.error('getMe error', { error: error.message, userId: req.user?.userId });
    res.status(500).json({ error: 'Failed to get user data' });
  }
};

// Read from real rows, so a round, question or trade made before this feature counts.
exports.getFirstSteps = async (req, res) => {
  try {
    const { userId } = req.user;
    const first = { where: { userId }, select: { id: true } };
    const [user, call, question, message, trade] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId }, select: { firstStepsDismissedAt: true } }),
      prisma.roundCall.findFirst(first),
      prisma.forumQuestion.findFirst(first),
      // FinBot's replies are stored under the asker's id, so they are left out.
      prisma.chatMessage.findFirst({ where: { userId, isBot: false, channel: { slug: LOUNGE_SLUG } }, select: { id: true } }),
      prisma.trade.findFirst(first),
    ]);
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({
      playedRound: Boolean(call),
      askedQuestion: Boolean(question || message),
      placedTrade: Boolean(trade),
      dismissed: Boolean(user.firstStepsDismissedAt),
    });
  } catch (error) {
    logger.error('getFirstSteps error', { error: error.message, userId: req.user?.userId });
    res.status(500).json({ error: 'Failed to get your first steps' });
  }
};

exports.dismissFirstSteps = async (req, res) => {
  try {
    // Only an empty date is written, so asking twice keeps the first one.
    await prisma.user.updateMany({
      where: { id: req.user.userId, firstStepsDismissedAt: null },
      data: { firstStepsDismissedAt: new Date() },
    });
    res.json({ dismissed: true });
  } catch (error) {
    logger.error('dismissFirstSteps error', { error: error.message, userId: req.user?.userId });
    res.status(500).json({ error: 'Failed to hide your first steps' });
  }
};
