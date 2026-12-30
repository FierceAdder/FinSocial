require('dotenv').config();

// The seed creates demo accounts with a public password.
if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed: NODE_ENV is production. The seed is for local and demo databases only.');
  process.exit(1);
}
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcrypt');
const STOCKS = require('../src/data/stocks');

const prisma = new PrismaClient();

const TRIBE_CHANNELS = [
  { name: "Beginner's Lounge", slug: 'beginners-lounge', description: 'Ask any question, no matter how basic. No judgment here!', type: 'text' },
  { name: 'IPO Watch', slug: 'ipo-watch', description: 'Discuss upcoming IPOs, GMP, subscriptions, and allotment tips.', type: 'text' },
  { name: 'Sector Spotlight', slug: 'sector-spotlight', description: 'IT, Pharma, Banking, FMCG, and beyond. Deep sector analysis.', type: 'text' },
  { name: 'Platform Help', slug: 'platform-help', description: 'Understand FinSocial features and navigate your portfolio.', type: 'text' },
  { name: 'Mutual Funds Corner', slug: 'mutual-funds', description: 'SIPs, index funds, and long-term investing strategies.', type: 'text' },
];

const DUMMY_USERS = [
  { email: 'vikram@demo.com', firstName: 'Vikram', lastName: 'Malhotra', experienceLevel: 'advanced', isVerified: true, verifiedReason: 'Expert Trader — 83% win rate over 245 trades', bio: 'Swing trader. Focus on momentum & breakouts. 10+ years market experience.' },
  { email: 'ananya@demo.com', firstName: 'Ananya', lastName: 'Patel', experienceLevel: 'advanced', isVerified: true, verifiedReason: 'Expert Trader — 71% win rate over 198 trades', bio: 'Value investor. Long-term positions in quality businesses.' },
  { email: 'rahul@demo.com', firstName: 'Rahul', lastName: 'Sharma', experienceLevel: 'intermediate', isVerified: false, bio: 'Learning the ropes. Love banking and FMCG stocks.' },
  { email: 'priya@demo.com', firstName: 'Priya', lastName: 'Menon', experienceLevel: 'intermediate', isVerified: false, bio: 'IT sector enthusiast. Following TCS, Infy closely.' },
  { email: 'arjun@demo.com', firstName: 'Arjun', lastName: 'Nair', experienceLevel: 'beginner', isVerified: false, bio: 'Just started my investing journey. Excited to learn!' },
  { email: 'meera@demo.com', firstName: 'Meera', lastName: 'Iyer', experienceLevel: 'beginner', isVerified: false, bio: 'SIP investor. Long-term wealth creation is my goal.' },
  { email: 'kiran@demo.com', firstName: 'Kiran', lastName: 'Rao', experienceLevel: 'intermediate', isVerified: false, bio: 'Options trader. Risk management first.' },
  { email: 'demo@finsocial.com', firstName: 'Demo', lastName: 'User', experienceLevel: 'beginner', isVerified: false, bio: 'Test account for demos.' },
];

async function main() {
  console.log('🌱 Starting rich seed...');

  // Stocks
  const stockMap = {};
  for (const s of STOCKS) {
    // Price 0 keeps a stock hidden and untradeable until the market sync stores a real close.
    const stock = await prisma.stock.upsert({
      where: { ticker: s.ticker },
      update: {},
      create: { ...s, price: 0, change: 0, changePct: 0 },
    });
    stockMap[s.ticker] = stock;
  }
  console.log(`✓ ${Object.keys(stockMap).length} stocks seeded`);
  console.log('  → Prices arrive when the server first syncs (or run npm run import-history)');

  // Tribe channels
  const channelMap = {};
  for (const c of TRIBE_CHANNELS) {
    const ch = await prisma.tribeChannel.upsert({
      where: { slug: c.slug },
      update: {},
      create: c,
    });
    channelMap[c.slug] = ch;
  }
  console.log(`✓ ${Object.keys(channelMap).length} tribe channels seeded`);

  // Users
  const pw = await bcrypt.hash('Demo@1234', 10);
  const userMap = {};
  for (const u of DUMMY_USERS) {
    const username = u.email.split('@')[0];
    const user = await prisma.user.upsert({
      where: { email: u.email },
      update: {},
      create: {
        ...u,
        username,
        passwordHash: pw,
        virtualBalance: 1000000,
      },
    });
    userMap[u.email] = user;
  }
  console.log(`✓ ${Object.keys(userMap).length} users seeded`);

  const users = Object.values(userMap);
  const vikram = userMap['vikram@demo.com'];
  const ananya = userMap['ananya@demo.com'];
  const rahul = userMap['rahul@demo.com'];
  const priya = userMap['priya@demo.com'];
  const arjun = userMap['arjun@demo.com'];
  const reliance = stockMap['RELIANCE.NS'];
  const tcs = stockMap['TCS.NS'];
  const hdfcbank = stockMap['HDFCBANK.NS'];
  const infy = stockMap['INFY.NS'];
  const bajfinance = stockMap['BAJFINANCE.NS'];

  // Trades for experienced users
  const tradeSeeds = [
    { userId: vikram.id, stockId: reliance.id, side: 'BUY', quantity: 100, executionPrice: 2780, totalValue: 278000, reason: 'Breakout above 200DMA', timestamp: daysAgo(30) },
    { userId: vikram.id, stockId: tcs.id, side: 'BUY', quantity: 50, executionPrice: 3210, totalValue: 160500, reason: 'Strong Q2 results', timestamp: daysAgo(25) },
    { userId: vikram.id, stockId: hdfcbank.id, side: 'BUY', quantity: 80, executionPrice: 1580, totalValue: 126400, reason: 'Banking sector re-rating', timestamp: daysAgo(20) },
    { userId: ananya.id, stockId: infy.id, side: 'BUY', quantity: 120, executionPrice: 1480, totalValue: 177600, reason: 'Undervalued vs peers', timestamp: daysAgo(45) },
    { userId: ananya.id, stockId: bajfinance.id, side: 'BUY', quantity: 30, executionPrice: 6200, totalValue: 186000, reason: 'NBFC credit growth thesis', timestamp: daysAgo(35) },
    { userId: rahul.id, stockId: hdfcbank.id, side: 'BUY', quantity: 50, executionPrice: 1620, totalValue: 81000, reason: 'Long-term hold', timestamp: daysAgo(15) },
    { userId: priya.id, stockId: tcs.id, side: 'BUY', quantity: 40, executionPrice: 3350, totalValue: 134000, reason: 'IT sector recovery', timestamp: daysAgo(10) },
  ];

  for (const t of tradeSeeds) {
    await prisma.trade.upsert({
      where: { id: `seed-trade-${t.userId}-${t.stockId}-${t.side}`.slice(0, 36) },
      update: {},
      create: { id: `seed-trade-${t.userId}-${t.stockId}-${t.side}`.slice(0, 36), ...t },
    }).catch(() => prisma.trade.create({ data: t }));
  }

  // Portfolio holdings
  const holdingSeeds = [
    { userId: vikram.id, stockId: reliance.id, totalQuantity: 100, averageCost: 2780 },
    { userId: vikram.id, stockId: tcs.id, totalQuantity: 50, averageCost: 3210 },
    { userId: vikram.id, stockId: hdfcbank.id, totalQuantity: 80, averageCost: 1580 },
    { userId: ananya.id, stockId: infy.id, totalQuantity: 120, averageCost: 1480 },
    { userId: ananya.id, stockId: bajfinance.id, totalQuantity: 30, averageCost: 6200 },
    { userId: rahul.id, stockId: hdfcbank.id, totalQuantity: 50, averageCost: 1620 },
    { userId: priya.id, stockId: tcs.id, totalQuantity: 40, averageCost: 3350 },
  ];

  for (const h of holdingSeeds) {
    await prisma.portfolioHolding.upsert({
      where: { userId_stockId: { userId: h.userId, stockId: h.stockId } },
      update: {},
      create: h,
    });
  }
  console.log('✓ Trades and holdings seeded');

  // Sentiment votes
  const sentimentSeeds = [
    { userId: vikram.id, stockId: reliance.id, vote: 'bullish' },
    { userId: vikram.id, stockId: tcs.id, vote: 'bullish' },
    { userId: ananya.id, stockId: infy.id, vote: 'bullish' },
    { userId: ananya.id, stockId: bajfinance.id, vote: 'bullish' },
    { userId: rahul.id, stockId: hdfcbank.id, vote: 'bullish' },
    { userId: priya.id, stockId: tcs.id, vote: 'neutral' },
    { userId: arjun.id, stockId: reliance.id, vote: 'neutral' },
  ];

  for (const s of sentimentSeeds) {
    await prisma.sentimentVote.upsert({
      where: { userId_stockId: { userId: s.userId, stockId: s.stockId } },
      update: {},
      create: s,
    });
  }
  console.log('✓ Sentiment votes seeded');

  // Forum Q&A
  const questionSeeds = [
    {
      userId: arjun.id,
      title: 'How do I read a candlestick chart as a beginner?',
      body: 'I just signed up and see these green and red candles everywhere. What do they mean and how do I use them to make decisions?',
      tags: ['Beginner', 'Technical Analysis', 'Charts'],
    },
    {
      userId: arjun.id,
      title: 'What is the difference between NSE and BSE?',
      body: 'I see stocks listed on both NSE and BSE. What is the difference and does it matter which one I buy from?',
      tags: ['Beginner', 'Stock Exchange'],
    },
    {
      userId: rahul.id,
      title: 'How to analyze bank stocks properly?',
      body: 'I want to invest in HDFC Bank but don\'t know the key metrics for banking. What are NIM, GNPA, PCR?',
      tags: ['Banking', 'Fundamental Analysis'],
    },
    {
      userId: priya.id,
      title: 'What is the impact of Fed rate cuts on Indian IT sector?',
      body: 'Will IT stocks like TCS and Infosys benefit from US Fed rate cuts? How does that flow through?',
      tags: ['Macro', 'IT', 'US Markets'],
    },
    {
      userId: userMap['meera@demo.com'].id,
      title: 'SIP vs lump sum — which is better for a beginner?',
      body: 'I have ₹5,000 per month to invest. Should I do SIP in index funds or wait and invest a lump sum?',
      tags: ['Mutual Funds', 'SIP', 'Beginner'],
    },
    {
      userId: userMap['kiran@demo.com'].id,
      title: 'How does implied volatility affect option premiums?',
      body: 'I keep seeing IV mentioned in options chains. How does it affect the price I pay for a call or put?',
      tags: ['Options', 'Derivatives', 'Intermediate'],
    },
    {
      userId: rahul.id,
      title: 'Is Reliance a good buy at ₹2900?',
      body: 'Reliance has been consolidating between 2850-3000 for weeks. Is this a good accumulation zone or should I wait for a breakout?',
      tags: ['RELIANCE', 'Technical Analysis', 'Energy'],
    },
    {
      userId: priya.id,
      title: 'How to interpret the RSI indicator?',
      body: 'The Signal Board shows RSI values. What does RSI above 70 or below 30 mean in practice?',
      tags: ['Technical Analysis', 'RSI', 'Intermediate'],
    },
  ];

  const createdQuestions = [];
  for (const q of questionSeeds) {
    const question = await prisma.forumQuestion.create({ data: q });
    createdQuestions.push(question);
  }

  // Answers
  const answerSeeds = [
    {
      questionId: createdQuestions[0].id,
      userId: vikram.id,
      body: 'A candlestick has a body (open to close price) and wicks (high and low). Green means the price closed higher than it opened (bullish). Red means it closed lower (bearish). The size of the body shows conviction — a long green body means strong buying. Wicks show where price was rejected. Start by identifying support/resistance zones where multiple wicks touch the same level.',
      isAccepted: true,
    },
    {
      questionId: createdQuestions[0].id,
      userId: ananya.id,
      body: 'Great question! Also look at patterns: a "Doji" (tiny body) means indecision. A "Hammer" (long lower wick, small body at top) at support is bullish. The FinSocial Signal Board uses these patterns alongside RSI and MACD to generate signals. Check the Stocks page for live examples!',
      isAccepted: false,
    },
    {
      questionId: createdQuestions[2].id,
      userId: ananya.id,
      body: 'For banks, the key metrics are: NIM (Net Interest Margin) — higher is better, above 3% is good. GNPA (Gross Non-Performing Assets) — lower is better, below 2% is healthy. PCR (Provision Coverage Ratio) — higher is safer, above 70% is good. ROE above 15% shows efficient capital use. HDFC Bank scores well on all these metrics historically.',
      isAccepted: true,
    },
    {
      questionId: createdQuestions[4].id,
      userId: vikram.id,
      body: 'For a beginner, SIP is almost always better. It averages your cost over time (rupee cost averaging), removes the emotional pressure of timing the market, and builds discipline. A Nifty 50 index fund SIP of ₹5K/month over 20 years at 12% CAGR grows to ₹49+ lakhs. The best time to start is now.',
      isAccepted: true,
    },
  ];

  for (const a of answerSeeds) {
    await prisma.forumAnswer.create({ data: a });
  }

  // Update vote counts for answered questions
  for (const q of createdQuestions.slice(0, 4)) {
    await prisma.forumQuestion.update({
      where: { id: q.id },
      data: { votes: Math.floor(Math.random() * 40) + 5 }
    });
  }

  console.log('✓ Forum Q&A seeded');

  // Tribe starter messages
  const starterMessages = {
    'beginners-lounge': [
      { userId: vikram.id, content: 'Welcome everyone! This is a safe space to ask ANY investing question. No such thing as a dumb question here. 👋' },
      { userId: ananya.id, content: 'Happy to help beginners! I started knowing nothing about stocks. Ask away!' },
      { userId: arjun.id, content: 'Hi! Just joined. How do I start with ₹10,000 as a first investment?' },
      { userId: vikram.id, content: '@Arjun Great question! Start with a Nifty 50 index fund. Low cost, instant diversification. Avoid individual stocks until you understand fundamentals.' },
    ],
    'sector-spotlight': [
      { userId: rahul.id, content: 'Banking sector update: RBI kept rates unchanged. HDFCBANK and SBIN likely to benefit from stable NIMs. Watching closely.' },
      { userId: vikram.id, content: 'IT sector seeing headwinds from slow US client spending. TCS guidance was cautious. Waiting for confirmation before adding.' },
      { userId: priya.id, content: 'Pharma is quietly outperforming. SUNPHARMA up 12% this quarter. Any sector specialists here?' },
    ],
    'ipo-watch': [
      { userId: ananya.id, content: 'Stay alert for upcoming IPOs this quarter! Always check GMP (Grey Market Premium) as an indicator of listing expectations.' },
      { userId: userMap['kiran@demo.com'].id, content: 'Reminder: apply via ASBA only. Never pay premium for IPO allotments — that\'s illegal.' },
    ],
    'platform-help': [
      { userId: vikram.id, content: 'Quick tip: Use the Signal Board on the Stocks page to see ML-powered BUY/SELL signals with confidence levels!' },
      { userId: ananya.id, content: 'For portfolio optimization, click "Optimize" in your Portfolio page to get AI-powered rebalancing suggestions.' },
    ],
    'mutual-funds': [
      { userId: ananya.id, content: 'Index funds vs active funds: For most investors, index funds win due to lower expense ratios. A 0.5% difference in expense ratio costs you lakhs over 20 years.' },
      { userId: userMap['meera@demo.com'].id, content: 'Which index fund do you recommend for a 10-year SIP? Nifty 50 or Nifty Next 50?' },
      { userId: ananya.id, content: 'Both! Nifty 50 for stability (large caps), Next 50 for growth potential. A 70/30 split is popular.' },
    ],
  };

  for (const [slug, messages] of Object.entries(starterMessages)) {
    const channel = channelMap[slug];
    if (!channel) continue;
    for (const msg of messages) {
      await prisma.chatMessage.create({
        data: { channelId: channel.id, userId: msg.userId, content: msg.content }
      });
    }
  }
  console.log('✓ Tribe starter messages seeded');

  // Seed initial signals
  const signalSeeds = [
    { stockId: reliance.id, verdict: 'BUY', confidence: 78, reasoning: 'RSI at 42 (neutral zone), MACD bullish crossover. 50-day MA above 200-day MA. Volume surge 18% above 20-day avg.', rsi: 42, macd: 12.4, source: 'ml' },
    { stockId: tcs.id, verdict: 'HOLD', confidence: 61, reasoning: 'RSI at 58, approaching overbought. MACD positive but flattening. Await Q3 guidance confirmation.', rsi: 58, macd: 8.2, source: 'ml' },
    { stockId: hdfcbank.id, verdict: 'BUY', confidence: 82, reasoning: 'Strong breakout above 1650 resistance. RSI 55, healthy. Volume 24% above average. Banking sector tailwinds.', rsi: 55, macd: 18.6, source: 'ml' },
    { stockId: infy.id, verdict: 'BUY', confidence: 71, reasoning: 'RSI 48, room to run. Positive earnings surprise expected. IT sector recovery thesis intact.', rsi: 48, macd: 6.8, source: 'ml' },
    { stockId: bajfinance.id, verdict: 'SELL', confidence: 65, reasoning: 'RSI 72, overbought territory. MACD showing bearish divergence. Consider booking profits.', rsi: 72, macd: -4.2, source: 'ml' },
  ];

  for (const s of signalSeeds) {
    await prisma.signal.create({ data: s });
  }
  console.log('✓ Initial signals seeded');

  // Leaderboard snapshots
  const lbData = [
    { userId: vikram.id, period: 'weekly', rank: 1, returnsPct: 8.42, tradeCount: 12, winRate: 0.83, portfolioValue: 1480000 },
    { userId: ananya.id, period: 'weekly', rank: 2, returnsPct: 6.18, tradeCount: 8, winRate: 0.75, portfolioValue: 1380000 },
    { userId: rahul.id, period: 'weekly', rank: 3, returnsPct: 4.21, tradeCount: 6, winRate: 0.67, portfolioValue: 1180000 },
    { userId: vikram.id, period: 'monthly', rank: 1, returnsPct: 22.4, tradeCount: 34, winRate: 0.71, portfolioValue: 1480000 },
    { userId: ananya.id, period: 'monthly', rank: 2, returnsPct: 18.7, tradeCount: 28, winRate: 0.69, portfolioValue: 1380000 },
    { userId: vikram.id, period: 'alltime', rank: 1, returnsPct: 48.2, tradeCount: 245, winRate: 0.72, portfolioValue: 1480000 },
    { userId: ananya.id, period: 'alltime', rank: 2, returnsPct: 38.7, tradeCount: 198, winRate: 0.65, portfolioValue: 1380000 },
  ];

  for (const lb of lbData) {
    await prisma.leaderboardSnapshot.create({ data: lb });
  }
  console.log('✓ Leaderboard snapshots seeded');

  console.log('\n🎉 Rich seed complete!');
  console.log('Demo credentials: any user above with password Demo@1234');
  console.log('e.g. vikram@demo.com / Demo@1234 (Verified Trader)');
}

function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d;
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
