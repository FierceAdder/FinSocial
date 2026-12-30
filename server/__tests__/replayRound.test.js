const { classifyReturn, buildRound } = require('../src/utils/replayRound');

const days = (n) => Array.from({ length: n }, (_, k) => ({
  date: new Date(Date.UTC(2024, 0, k + 1)),
  open: 100 + k, high: 102 + k, low: 99 + k, close: 101 + k, volume: k < 90 ? 500 : 1000,
}));

describe('classifyReturn', () => {
  it('keeps both thresholds flat', () => {
    expect([1.5, 1.51, -1.5, -1.51, 0].map(classifyReturn)).toEqual(['FLAT', 'UP', 'FLAT', 'DOWN', 'FLAT']);
  });
});

describe('buildRound', () => {
  it('shows 90 bars up to the cut and 5 after it, rebased, without dates', () => {
    const round = buildRound(days(100), 92);
    expect(round.bars).toHaveLength(90);
    expect(round.outcomeBars.map((b) => b.i)).toEqual([90, 91, 92, 93, 94]);
    expect(round.bars[0].i).toBe(0);
    expect(round.bars[89].c).toBe(100);
    expect(round.bars[0].c).toBeCloseTo((104 / 193) * 100);
    expect(Object.keys(round.bars[0]).sort()).toEqual(['c', 'h', 'i', 'l', 'o', 'v']);
    const average = round.bars.reduce((s, b) => s + b.v, 0) / 90;
    expect(average).toBeCloseTo(1);
  });

  it('rounds the return to 2 decimals before classifying it', () => {
    const flat = days(95).map((b) => ({ ...b, close: 1000 }));
    flat[94].close = 1015.04; // 1.504% rounds to 1.5
    expect(buildRound(flat, 89)).toMatchObject({ returnPct: 1.5, outcome: 'FLAT' });
  });

  it('refuses a cut without enough bars on either side', () => {
    expect(() => buildRound(days(100), 88)).toThrow(RangeError);
    expect(() => buildRound(days(100), 95)).toThrow(RangeError);
  });
});
