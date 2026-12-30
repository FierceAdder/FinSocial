/**
 * Writes the landing page's practice rounds to client/src/data/demoRounds.json.
 *   DATABASE_URL=... node prisma/export-demo-rounds.js
 * The draw is random with a fixed seed: the same history always gives the same six rounds.
 * The model's guess comes only from OosPrediction (made without seeing that year), else null.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');
const { buildRound, SHOWN, HORIZON } = require('../src/utils/replayRound');

const SEED = 20261230;
const COUNT = 6;
const FIRST_CUT = new Date('2020-01-01');
const OUT = path.join(__dirname, '../../client/src/data/demoRounds.json');

function mulberry32(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round2 = (n) => Math.round(n * 100) / 100;
const slim = (bars) => bars.map((b) => ({ i: b.i, o: round2(b.o), h: round2(b.h), l: round2(b.l), c: round2(b.c), v: round2(b.v) }));

async function modelGuess(db, stockId, date) {
  const [{ found }] = await db.$queryRaw`SELECT to_regclass('"OosPrediction"') IS NOT NULL AS found`;
  if (!found) return null;
  const [p] = await db.$queryRaw`SELECT "sellProb", "holdProb", "buyProb" FROM "OosPrediction"
    WHERE "stockId" = ${stockId} AND date = ${date} ORDER BY "modelVersion" DESC LIMIT 1`;
  if (!p) return null;
  const probs = [p.sellProb, p.holdProb, p.buyProb];
  return ['DOWN', 'FLAT', 'UP'][probs.indexOf(Math.max(...probs))];
}

async function main() {
  const db = new PrismaClient();
  try {
    // Prices run 31 days behind (IST), so nothing newer may be exported.
    const marketDate = new Date(Date.now() + 5.5 * 3600e3 - 31 * 86400e3);
    const stocks = await db.stock.findMany({
      orderBy: { ticker: 'asc' },
      include: { history: { where: { date: { lte: marketDate } }, orderBy: { date: 'asc' } } },
    });
    const pool = stocks
      .map((s) => ({
        ...s,
        cuts: s.history.map((b, i) => i).filter((i) => i >= SHOWN - 1 && i + HORIZON < s.history.length && s.history[i].date >= FIRST_CUT),
      }))
      .filter((s) => s.cuts.length);
    if (pool.length < COUNT) throw new Error(`Need ${COUNT} stocks with enough history, found ${pool.length}`);

    const random = mulberry32(SEED);
    const pick = (list) => list[Math.floor(random() * list.length)];
    let drawn = [];
    // Redraw the whole set until it has an Up, a Flat and a Down, so no single round is hand-picked.
    for (let attempt = 0; new Set(drawn.map((d) => d.round.outcome)).size < 3; attempt += 1) {
      if (attempt > 500) throw new Error('This history never gives all three outcomes');
      const left = [...pool];
      drawn = Array.from({ length: COUNT }, () => {
        const [stock] = left.splice(Math.floor(random() * left.length), 1);
        const cut = pick(stock.cuts);
        return { stock, cut, round: buildRound(stock.history, cut) };
      });
    }

    const rounds = [];
    for (const [n, { stock, cut, round }] of drawn.entries()) {
      const { date } = stock.history[cut];
      const guess = await modelGuess(db, stock.id, date);
      rounds.push({
        id: `demo-${n + 1}`,
        horizon: HORIZON,
        bars: slim(round.bars),
        answer: {
          ticker: stock.ticker,
          name: stock.name,
          sector: stock.sector,
          cutDate: date.toISOString().slice(0, 10),
          outcomeBars: slim(round.outcomeBars),
          returnPct: round.returnPct,
          outcome: round.outcome,
          model: guess,
        },
      });
      console.log(stock.ticker, date.toISOString().slice(0, 10), round.returnPct, round.outcome, 'model', guess);
    }
    fs.writeFileSync(OUT, `${JSON.stringify(rounds)}\n`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
