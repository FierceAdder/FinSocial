# FinSocial: from hackathon demo to flagship

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A hosted app that is safe for strangers, useful to a beginner in five minutes, and has one feature a recruiter remembers.

**Architecture:** Keep the current stack. Move the market onto stored daily history that runs 31 days behind, then build a scored game, the landing page and the community features on top.

**Tech Stack:** React 19, Vite, Express 5, Prisma 5, Postgres, Redis/Bull, Flask/XGBoost, FastAPI/Gemini. No new UI or animation library.

**Spec:** `Problem Statement.pdf`, plus the decisions below. All phases are approved and detailed below.

**Evidence:** four code audits, with the critical claims re-checked by hand. Baseline on 30 December 2026: all 51 tests pass (server 15, client 21, ML 6, AI 9), the client builds, and lint has 3 warnings and no errors. The production database and Render logs have not been seen.

## The idea: Blind Replay
You see 90 days of a real NSE stock with its name and dates hidden. You call up, flat or down for the next 5 trading days and say why. Then the name, the outcome, the crowd's split and the model's call are revealed.

- **Beginners:** practice with instant feedback, and no fear of looking foolish.
- **Empty community:** it works for the first user. Later players are compared with everyone who played that round.
- **Fair scores:** names are hidden, so answers are hard to look up. Mentor badges come from this record, not a signup dropdown.
- **Portfolio:** "you vs the crowd vs the model", with honest statistics, is unusual and easy to demo.

I first suggested scoring live signals. That would need about 12 weeks before any number meant much. The regulator's rule below also works against it.

## Your decisions (my pick is first in each)
1. **Price data: decided.** Everything runs 31 days behind. SEBI set a uniform 30-day lag for educational use of price data from 1 July 2026 ([summary](https://taxguru.in/sebi/norms-sharing-usage-price-data-educational-purposes.html), [NSE circular](https://nsearchives.nseindia.com/content/circulars/COMP74156.pdf)). This also matches the PS, which asks for historical replay.
2. **Order.** Pick: safety, Blind Replay, landing, first trade, community. Alternative: landing second, without a playable round.
3. **Existing data: decided.** The production database is not touched by this work. Migrations are additive and remove duplicate price rows in SQL, so no reset is needed.
4. **Execution.** Pick: subagent-driven, with a reviewer per task, because Phase 1 covers security and money logic. Alternative: I build it all in this session, which costs less.

## Global Constraints
- Work on a branch, with one commit per task. Nothing is deployed and no production data changes without your yes.
- Take a `pg_dump` before any production schema change. New columns are nullable.
- Never show an invented number, testimonial or signal. If data is missing, say so.
- Every page works at 360px wide, by keyboard and with reduced motion.
- Never expose, store or fetch a price bar newer than the market date (31 days ago, IST).
- Local checks use the throwaway database `postgresql://finsocial:dev@localhost:55432/finsocial_dev` and `redis://localhost:56379`, passed as environment variables on the command line. Never read or edit any `.env` file, never contact the hosted app, never push.
- Follow existing patterns and reuse shared CSS classes in `client/src/index.css`. No em dashes in user-facing copy. No emoji as icons.
- Server tests: Jest in `server/__tests__/`, mocking `@prisma/client` and `bull`. Client tests: Vitest.

## Review Focus
- Two trades at the same moment: the balance never goes wrong (Task 2).
- A malformed chat message: the server stays up (Task 1).
- Render asleep on first visit: the page says it is waking up (Task 8).
- A failed request: an error with retry, never a fake ₹10L portfolio (Task 7).
- A player inspecting network traffic: no name or date before they call (Phase 2).

---

# Phase 1: Safe and honest

### Task 0: Baseline
- [x] Install dependencies, then run all tests, lint and the build.
- [ ] Add `.codegraph/` to `.gitignore`.
- [ ] Update the vulnerable packages. `npm audit` lists 16 affected production packages on the server and 11 on the client, with one critical in each. Avoid major version jumps, and re-run all tests.

### Task 1: One bad message cannot crash the server
**Files:** create `server/src/utils/chatMessage.js`; modify `server/src/socket.js`; test `server/__tests__/chatMessage.test.js`

**Produces:** `parseChatMessage(data) -> { roomId, text } | null`
- [ ] Failing tests:
```js
expect(parseChatMessage(undefined)).toBeNull();
expect(parseChatMessage({ roomId: 'r1', content: 42 })).toBeNull();
expect(parseChatMessage({ roomId: 'r1', content: 'x'.repeat(2001) })).toBeNull();
expect(parseChatMessage({ roomId: 'r1', content: ' hi ' })).toEqual({ roomId: 'r1', text: 'hi' });
```
- [ ] Implement it. Use it in `send_message`, require that the socket has joined the room, and cap at 10 messages per 10 seconds per user.
- [ ] Reply through the socket acknowledgement, so the client keeps the text when a send fails.

### Task 2: Trades that cannot create money
**Files:** create `server/src/services/tradeService.js`; modify `tradesController.js`; test `server/__tests__/tradeService.test.js`

**Produces:** `applyTrade(tx, { userId, stock, side, quantity }) -> { trade, holding, newBalance }`
- [ ] Failing tests with a fake `tx`: a BUY whose balance `updateMany` returns `{ count: 0 }` rejects with `Insufficient balance` and writes no holding; a SELL above the held quantity rejects.
- [ ] Implement. Update the user row first with `updateMany` and `decrement` or `increment`. That locks the row, so one user's trades run in turn.
- [ ] Check against real Postgres: 20 parallel buys with cash for 5 must give exactly 5 trades.
- [ ] Cap `reason` at 280 characters, and add `.catch` to both bare `notificationQueue.add` calls.

### Task 3: Close the expensive open doors
**Files:** `server/src/routes/feed.js`, `stocksController.js`, `quoteService.js`, `client/src/pages/Home.jsx`, `nginx/nginx.conf`, both `app.py` files
- [ ] Test: `GET /api/stocks/AAPL` returns 404, and `stock.create` is never called. Look up the stock before quoting, and delete the create branch.
- [ ] Test: `POST /api/feed/signals/refresh` and `/news/refresh` return 404. Delete both routes and their buttons; the scheduled jobs already do this work.
- [ ] Require an `X-Internal-Key` header matching `INTERNAL_SERVICE_KEY` on every ML and AI POST. Ship the callers first, then enforcement.
- [ ] Remove the public `/ml/` and `/ai/` proxy locations. Limit FinBot to 20 messages per user per hour.

### Task 4: Signup that works and badges that mean something
**Files:** `authController.js`, `client/src/pages/Auth.jsx`, `client/src/components/Sidebar.jsx`
- [ ] Test: registering with password `abc` returns 400 and `field: 'password'`. Today it returns 500; use `error.issues[0]`.
- [ ] Test: the generated username does not contain the email's local part.
- [ ] Return `isVerified` at login. The sidebar shows "Verified Trader" only when it is true.
- [ ] Remove the Google, GitHub, "Forgot password?" and "Remember me" controls that do nothing.

### Task 5: Make "anonymous" true
**Files:** `server/src/utils/feedAnonymize.js`, `socialController.js`, `server/src/routes/social.js`
- [ ] Test: the label differs from the current unsalted hash and is stable per user. Use HMAC with the server secret.
- [ ] Test: another user's profile response has no holdings. Holdings become visible to the owner only.

### Task 6: Signals that do not mislead
**Files:** `signalRefresher.js`, `ml-service/app.py`, `client/src/pages/Stocks.jsx`, `Home.jsx`
- [ ] Test: community votes do not change the stored model confidence. Show the two separately.
- [ ] Test: a second refresh with the same verdict sends no notification. Today watchers can be notified every 5 minutes.
- [ ] Set the `ML_BUY_BIAS` default to 0, and label rule-based output as rule-based.
- [ ] Replace the BUY/SELL badge made from today's price move with "No signal", and the made-up 60/25/15 sentiment with "Unavailable".

### Task 7: Usable on a phone
**Files:** `Layout.jsx`, `Tribe.jsx`, `Forum.jsx`, `Stocks.jsx`, `Portfolio.jsx`, `NotificationPanel.jsx`, `index.css`, `tribeController.js`, `client/vercel.json`
- [ ] The menu closes after navigation. The notification panel has a close button and Escape.
- [ ] The Tribe room list becomes a picker below 600px; today it takes 220px. FinBot no longer covers the send button. The Forum sidebar stacks.
- [ ] Rooms load the newest 200 messages, and rejoin after a reconnect.
- [ ] Stocks, Portfolio and Home show loading, and an error with retry.
- [ ] Refreshing `/app/stocks` on Vercel loads the app. Add the fallback after the `/api` rewrite.
- [ ] Check each page in a browser at 360, 768 and 1440px.

### Task 8: Operable in public
**Files:** `server/entrypoint.sh`, `server/prisma/migrations/`, `.github/workflows/deploy.yml`, `server/prisma/seed.js`, `client/src/App.jsx`, `README.md`
- [ ] Replace `db push` with a baselined `migrate deploy`. Rehearse on a restored copy first.
- [ ] Stop dropping the AI service's tables on every boot.
- [ ] The client deploys only when all four test jobs pass. CI runs every Python test file.
- [ ] Wake the API from the landing page, and show "waking up" on slow first requests.
- [ ] Load routes lazily. Record `lastSeenAt` at most once an hour, so you can state real active-user numbers.
- [ ] The seed refuses to run in production. Remove README claims the code does not support: RAG, copy trading, error reporting.

---

# Phase 2: Practice market and Blind Replay

### Task 9: The market runs 31 days behind
**Files:** create `server/src/utils/marketClock.js`, `server/src/services/marketSync.js`, `server/src/routes/market.js`, a Prisma migration; modify `stockHistoryRange.js`, `stockHistoryUpsert.js`, `quoteService.js`, `import-history.js`, `stocksController.js`, `feedController.js`, `jobs/index.js`, `jobs/workers.js`, `ml-service/app.py`, `client/src/components/Layout.jsx`, `Sidebar.jsx`, `client/src/constants/` chart ranges, `Hindsight.jsx`; tests `server/__tests__/marketClock.test.js`, `marketSync.test.js`

**Produces:** `MARKET_LAG_DAYS = 31`; `marketDate(now = new Date()) -> Date` (UTC midnight of the IST calendar day, minus 31 days); `toBarDate(date) -> Date` (UTC midnight of that instant's IST calendar day); `syncMarket() -> { imported, priced }`; `GET /api/market -> { date: 'YYYY-MM-DD', lagDays: 31 }`
- [ ] Tests: `marketDate(new Date('2026-12-30T20:00:00Z'))` is `2026-11-30T00:00:00.000Z`; at `2026-12-30T10:00:00Z` it is `2026-11-29T00:00:00.000Z`. `toBarDate(new Date('2026-11-27T03:45:00Z'))` is `2026-11-27T00:00:00.000Z`.
- [ ] Migration: normalise `StockHistory.date` to `toBarDate` semantics, deleting duplicates per stock and day (keep the row with the higher volume), and delete rows newer than the market date in the job, not in SQL.
- [ ] `syncMarket()`: per stock, fetch daily Yahoo bars from the last stored bar (or 10 years back) up to `marketDate()`, upsert them, then set `Stock.price`, `change`, `changePct`, `high52`, `low52`, `volume`, `lastUpdated` from bars on or before `marketDate()`. All existing readers of `Stock.price` then follow the clock unchanged. Keep evaluating price alerts on change. One stock failing does not stop the rest.
- [ ] Run it at startup and daily at 01:00 IST. Remove live quote jobs, intraday charts, the `1d` range, request-time quote and history calls, and Alpha Vantage. Delete code that becomes unused.
- [ ] News API returns only articles published on or before the end of the market date, with an honest empty state.
- [ ] ML `/predict`: remove the yfinance fallback, and return `as_of` (date of the last bar used).
- [ ] The app header shows "Market date" with the date and a short explanation that prices run 31 days behind for learning.
- [ ] Hindsight: fix annualised loss maths (signed return), and reset the price when the date or stock changes.

### Task 10: Blind Replay rounds, server
**Files:** create `server/src/services/roundService.js`, `server/src/controllers/roundsController.js`, `server/src/routes/rounds.js`, migration; modify `schema.prisma`, `app.js`; test `server/__tests__/rounds.test.js`

**Consumes:** `marketDate`, `toBarDate`. **Produces:**
- `ReplayRound { id, stockId, cutDate, bars Json, outcomeBars Json, returnPct Float, outcome String, createdAt }`, unique on `[stockId, cutDate]`
- `RoundCall { id, roundId, userId, direction String, reason String?, correct Boolean, createdAt }`, unique on `[roundId, userId]`
- `OosPrediction { id, stockId, date, sellProb, holdProb, buyProb, modelVersion }`, unique on `[stockId, date, modelVersion]`
- `classifyReturn(pct) -> 'UP' | 'FLAT' | 'DOWN'`; `buildRound(bars, cutIndex) -> { bars, outcomeBars, returnPct, outcome }`; `scoreCalls(calls) -> { n, correct, hitRate|null, baseline|null, low|null, high|null }`
- `GET /api/rounds/next`, `POST /api/rounds/:id/call`, `GET /api/rounds/me`, `GET /api/rounds/:id` (all signed in)
- [ ] Tests: `classifyReturn(1.5)` is `FLAT`, `classifyReturn(1.51)` is `UP`, `classifyReturn(-1.51)` is `DOWN`. `buildRound` uses 90 bars up to and including the cut and 5 after it, with every price divided by the cut close and multiplied by 100, so the last visible close is exactly 100. Bars carry index `i`, not dates.
- [ ] Test: the JSON of `GET /next` and of `GET /:id` before a call contains only `id`, `bars` and `horizon`; it contains no ticker, name, sector, date, outcome, return or call counts.
- [ ] `next`: the uncalled round with the most calls first, otherwise create one from a random stock and cut. Handle the unique race by reading the existing row.
- [ ] `call`: `direction` must be `UP`, `FLAT` or `DOWN`; `reason` at most 280 characters; a second call returns 409. It returns the reveal: ticker, name, sector, cut date, outcome bars, return, outcome, `correct`, the crowd split with its count, and the model's call or null.
- [ ] `scoreCalls`: 95% Wilson interval; `baseline` is the share of the most common outcome among the same rounds; `hitRate` and the interval are null below 20 calls.

### Task 11: Blind Replay, client
**Files:** create `client/src/pages/Replay.jsx`, `client/src/components/ReplayRound.jsx`, `client/src/components/ReplayChart.jsx`, `client/src/components/replay.css`; modify `App.jsx`, `Sidebar.jsx`; tests beside them

**Produces:** `<ReplayRound round onCall reveal onNext busy error />` and `<ReplayChart bars outcomeBars revealed />`. Both are presentational with no API calls, because the landing page reuses them.
- [ ] `ReplayChart` is hand-written SVG candles with no chart library. It has a text alternative stating the visible trend. Up and down candles differ by fill as well as colour.
- [ ] Three buttons: Up, Flat, Down, with "more than 1.5% in 5 trading days" explained in plain words, plus an optional reason. Keys 1, 2, 3 work when focus is not in a text field.
- [ ] Reveal: the outcome candles draw in one after another using transform and opacity (60ms stagger, 240ms each, `cubic-bezier(0.23, 1, 0.32, 1)`), then name, date, result, crowd and model. Reduced motion shows the end state at once. The result is announced through a polite live region.
- [ ] Crowd split appears only with 5 or more calls; below that, say how many people have played it.
- [ ] Your record: calls made, and below 20 "N more calls until your score shows", then hit rate, interval and baseline together.
- [ ] Errors keep the player's choice and offer retry.

### Task 12: An honest model
**Files:** create `ml-service/walk_forward.py`, `ml-service/test_walk_forward.py`; modify `train_model.py`, `ml_features.py`, `README.md`; output `ml-service/models/metrics.json`

**Produces:** `date_folds(dates, n_folds, embargo=5) -> list[(train_dates, test_dates)]`; `python walk_forward.py --write` fills `OosPrediction`
- [ ] Tests: no date is in both sides of a fold; at least 5 trading dates separate the last training date and the first test date; every test date is later than every training date.
- [ ] Early stopping uses a validation slice cut from the end of the training dates, never the test fold. Clean each ticker with `prepare_ohlcv_history` before features. Training without a database requires `--synthetic` and never overwrites the real model.
- [ ] `metrics.json`: per fold and overall accuracy, macro AUC and log loss for the model, the majority class, and logistic regression; plus date range, row count and tickers.
- [ ] `--write` stores out-of-fold predictions only. The model's round call is the class with the highest probability.
- [ ] The model choice follows the evaluation in the controller's dispatch note.

### Task 13: Leaderboard and earned mentors
**Files:** modify `workers.js`, `leaderboardController.js`, `userStats.js`, `Home.jsx`, `Profile.jsx`, `schema.prisma`; create `server/src/services/standings.js`; test `server/__tests__/standings.test.js`

**Consumes:** `scoreCalls`. **Produces:** `rankPlayers(rows) -> rows` sorted by Wilson low bound, then call count; `isMentor({ n, low, baseline }) -> boolean`
- [ ] Tests: `isMentor({ n: 99, low: 0.9, baseline: 0.4 })` is false; `isMentor({ n: 100, low: 0.41, baseline: 0.4 })` is true; `isMentor({ n: 100, low: 0.4, baseline: 0.4 })` is false. A player with 3 correct of 3 is not ranked, because ranking needs 20 calls.
- [ ] Week, month and all time use only calls made in that period. Replace snapshots inside one transaction.
- [ ] The hourly job sets `isVerified` and a factual `verifiedReason`, such as "58% over 120 Blind Replay calls (baseline 41%)", and removes it when no longer met.
- [ ] The board shows rate, calls and baseline, with an empty state that links to Blind Replay. Phones can change the period.

# Phase 3: Landing page

### Task 14: Playable landing page
**Files:** rewrite `client/src/pages/Landing.jsx`; create `client/src/pages/landing.css`, `client/src/data/demoRounds.json`, `server/prisma/export-demo-rounds.js`; delete every other landing component, hook, scene and slide file and all `.landing-*` rules in `index.css`; modify `client/package.json`, `client/index.html`; create `client/public/robots.txt`, `client/public/og.png`; test `client/src/__tests__/Landing.test.jsx`

**Consumes:** `<ReplayRound>` from Task 11.
- [ ] The first viewport is a playable round beside a short headline and one signup action. It works with no API, using 6 real rounds exported from stored history. Never claim a crowd result here, because there is none.
- [ ] Sections, one idea each: play a round; what the reveal teaches; a beginner's question answered in the Lounge, using the real product components or markup and labelled as an example; how scores work, with the baseline explained; sign up. Footer states: simulated, prices 31 days behind, not investment advice.
- [ ] Remove `three`, `@react-three/fiber`, `@react-three/drei`, the wheel hijack, backdrop blurs, gradient text, count-up numbers, marquee, invented testimonials, uppercase monospace labels and icon cards.
- [ ] Own visual direction, committed fully and readable at a glance. Self-hosted fonts at most two families, subset woff2, `font-display: swap`. Light theme, consistent with the signed-in app's tokens.
- [ ] Motion: one hero entrance, the reveal, and press and hover feedback. Transform and opacity only, native scrolling, reduced-motion support.
- [ ] Budget, measured on the production build: first load at most 180 KB gzipped JavaScript, Lighthouse mobile LCP under 2.0s and CLS under 0.05.
- [ ] Title, description, Open Graph and Twitter tags, a 1200x630 `og.png`, `robots.txt`.
- [ ] No horizontal scroll at 320, 360, 768, 1024 and 1440px. Keyboard use and visible focus throughout.

# Phase 4: First-trade path

### Task 15: From signup to first trade
**Files:** create `client/src/components/Modal.jsx`, `TradeModal.jsx`, `FirstSteps.jsx`; modify `Stocks.jsx`, `Home.jsx`, `Auth.jsx`, `schema.prisma`, `authController.js`, `server/src/routes/auth.js`; tests for each component and `server/__tests__/onboarding.test.js`

**Produces:** `<Modal title onClose>` (focus trap, Escape, returns focus, used for every existing modal); `GET /api/auth/first-steps -> { playedRound, askedQuestion, placedTrade, dismissed }`; `POST /api/auth/first-steps/dismiss`
- [ ] Steps are derived from real rows (a `RoundCall`, a `ForumQuestion` or Lounge `ChatMessage`, a `Trade`). The only new column is a nullable `User.firstStepsDismissedAt`.
- [ ] After signup the user lands on `/app/replay`. Home shows the three steps until done or dismissed.
- [ ] `TradeModal` shows cash, owned quantity, price with its market date, the total and what is left. It blocks impossible orders before submit and confirms with the returned execution price.
- [ ] No `window.alert` remains in the client.

### Task 16: Plain words
**Files:** create `client/src/constants/glossary.js`, `client/src/components/Term.jsx`; modify pages where terms appear; test `Term.test.jsx`

**Produces:** `<Term id="rsi">RSI</Term>`
- [ ] Define P&L, lakh, HOLD, BUY signal, SELL signal, confidence, RSI, MACD, P/E, 52-week high and low, volume, candlestick, average cost, market date, baseline, Sharpe ratio, SIP, IPO, Tribe, Hindsight, sentiment. Each has at most 30 words and assumes no prior knowledge.
- [ ] It is a real button with `aria-expanded` that works by tap, hover and keyboard, closes on Escape, and stays inside a 320px screen.

### Task 17: Nobody waits in an empty room
**Files:** modify `server/src/socket.js`, `tribeController.js`, `Tribe.jsx`, `gen-ai-service/app.py`; create `server/src/services/finbotService.js`; test `server/__tests__/finbotService.test.js`

**Produces:** `askFinbot({ message, history }) -> { reply, source }`, `postFinbotMessage(channelId, reply)`
- [ ] `@finbot` in a room saves and broadcasts the reply as a bot message, once, from the server.
- [ ] In Beginner's Lounge, a message ending in `?` with no human reply after 2 minutes gets one FinBot answer, labelled "FinBot, automated". Test with fake timers that a human reply cancels it.
- [ ] Prompts use system instructions, cap input at 2000 characters, and refuse to tell anyone what to buy. When the model is unavailable, say so. Never store canned filler as an answer or a news summary.

# Phase 5: Community

### Task 18: A feed people can use
**Files:** create `client/src/components/CommunityFeed.jsx`, `server/src/controllers/feedSocialController.js`, migration; modify `schema.prisma`, `routes/feed.js`, `feedController.js`, `tradesController.js`, `feedAnonymize.js`, `Home.jsx`; test `server/__tests__/feedSocial.test.js`

**Produces:** `FeedReaction` unique on `[eventId, userId]` with type `agree | curious | cautious`; `FeedComment` (at most 500 characters); `TickerFollow` unique on `[userId, stockId]`; `FeedEvent.ticker` nullable and backfilled
- [ ] Endpoints: `PUT` and `DELETE /api/feed/:id/reaction`, `GET` and `POST /api/feed/:id/comments`, `DELETE /api/feed/comments/:id` (author only), `PUT` and `DELETE /api/feed/follow/:ticker`, `GET /api/feed?following=1`.
- [ ] Test: commenters are pseudonymous, exactly like traders, and no response contains a `userId`.
- [ ] Copy trade: a button opens `TradeModal` prefilled with stock and side. The user chooses the quantity and confirms. Remove the old copy endpoint, which copied blindly.
- [ ] "Trending" counts trades in the last 7 days per stock, not price gains.

### Task 19: Calls the community backs
**Files:** create `server/src/services/callService.js`, `controllers/callsController.js`, `routes/calls.js`, `client/src/pages/Signals.jsx`, `client/src/components/CallCard.jsx`, migration; modify `schema.prisma`, `app.js`, `App.jsx`, `Sidebar.jsx`, `Stocks.jsx`, `jobs`; test `server/__tests__/calls.test.js`

**Produces:** `CommunityCall { id, userId, stockId, direction 'BUY'|'SELL', reason, barDate, entryPrice, status 'open'|'scored', returnPct?, correct?, createdAt }`, `CallBacking` unique on `[callId, userId]`; `scoreCall(call, bars) -> { returnPct, correct } | null`
- [ ] Tests: `scoreCall` is null with fewer than 5 bars after `barDate`; it uses the close of the 5th; a BUY is correct above +1.5%, a SELL below -1.5%.
- [ ] A reason of 20 to 500 characters is required. One open call per user and stock. Nobody can back their own call.
- [ ] The Signals page shows community calls by backing, and model signals as a separate tab with confidence, source, reasoning and `as_of`. Community consensus per stock is shown apart from model confidence.
- [ ] Say on the page that these calls do not count towards mentor status, because past prices can be looked up.

### Task 20: Rounds with your tribe
**Files:** modify `schema.prisma` (nullable `ChatMessage.roundId`), `tribeController.js`, `Tribe.jsx`, `routes/tribe.js`; create `client/src/components/RoundCard.jsx`; test `server/__tests__/tribeRound.test.js`
- [ ] "Start a round" posts a round card in the room. Each member plays it in place. The room's split and reasons appear only to people who have made their call, and update live.
- [ ] Test: the message payload contains only the round id, never its answer.

### Task 21: Finish
**Files:** `README.md`, `client/README.md`, `docs/DATABASE_ER_AND_USER_FLOW.md`, `docker-compose.yml`, seed files, the `.env.example` files
- [ ] Reseed the throwaway database. Walk the whole path in a real browser at 360 and 1440px: landing round, signup, round, question, trade, feed, call, tribe round. Fix what breaks.
- [ ] Rewrite the README around Blind Replay, with real screenshots, real model metrics, how to run it, and what is deliberately not claimed.
- [ ] Write `docs/DEPLOY.md`: the exact order for the owner to deploy, including backup, migration baseline, new environment variables and rollback.

# After the last task
Run every test suite, lint and the client build. Expected: all pass, with no lint errors.
