const { marketDate, marketDayEnd, toBarDate, MARKET_LAG_DAYS } = require('../src/utils/marketClock');

it('is the IST calendar day, 31 days back, at UTC midnight', () => {
  expect(MARKET_LAG_DAYS).toBe(31);
  expect(marketDate(new Date('2026-12-30T20:00:00Z')).toISOString()).toBe('2026-11-30T00:00:00.000Z');
  expect(marketDate(new Date('2026-12-30T10:00:00Z')).toISOString()).toBe('2026-11-29T00:00:00.000Z');
  expect(marketDayEnd(new Date('2026-12-30T10:00:00Z')).toISOString()).toBe('2026-11-29T18:29:59.999Z');
});

it('dates a bar by its IST day', () => {
  expect(toBarDate(new Date('2026-11-27T03:45:00Z')).toISOString()).toBe('2026-11-27T00:00:00.000Z');
  expect(toBarDate(new Date('2026-11-26T18:30:00Z')).toISOString()).toBe('2026-11-27T00:00:00.000Z');
});
