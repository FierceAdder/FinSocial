# FinSocial

**Practise investing in Indian shares, with pretend money and other people.** You guess what a real share did next before you are told its name, and the app scores you honestly against the laziest possible strategy.

Built for the Fidelity Hackathon 2026 (community-driven virtual brokerage).

**Hosted version:** https://fin-social-eight.vercel.app (it runs what was last merged to `main`, and a free host can take a minute to wake)

![The landing page with a playable round](docs/images/landing.png)

## Blind Replay

Most paper-trading apps reward luck in a rising market. Blind Replay takes that away:

1. You see 90 days of a real share's chart. The name and dates are hidden.
2. You call the next 5 trading days: up, flat or down (flat is a move of 1.5% or less).
3. The name, the result, other players' calls and the computer model's call are revealed.

Your score appears after 20 calls, always beside what you would have scored by giving the most common answer every time. A Mentor badge needs 100 calls and a result that luck is unlikely to explain. You can play on the landing page without an account.

![A round after the reveal](docs/images/reveal.png)

## The rest of the app

| Part | What it does |
|------|--------------|
| **Dashboard** | Your practice money, the whole market in one coloured map, a price chart, the largest expected moves, and the community feed |
| **Stocks** | 25 large Indian shares with charts, a 52-week range, votes, a watchlist and price alerts |
| **Trading** | ₹10,00,000 of pretend money. Trades fill at the closing price of the market date |
| **Portfolio** | What you hold, by type of business, and a comparison with a different mix |
| **Signals** | People post BUY or SELL calls with a reason, and each is scored after 5 trading days. The model's figures are on a separate tab |
| **Hindsight** | Pick a past date, make a pretend trade, then see what came next |
| **Tribe rooms** | Live chat, polls, shared Blind Replay rounds, and FinBot when nobody has answered |
| **Forum** | Questions, answers and votes |
| **Plain words** | Tap an underlined word such as P&L or RSI for a one-sentence meaning |

It has light and dark themes, works from 360 px wide, and turns its motion off for people who ask their device for less.

![The dashboard in dark mode](docs/images/dashboard-dark.png)
![Hindsight after a pretend trade](docs/images/hindsight.png)
![Landing page and dashboard on a phone](docs/images/phone.png)

## How good is the model?

Tested year by year, 2020 to 2026, on 40,920 predictions about dates it had not been trained on (`ml-service/models/metrics.json`):

| Question | Result | Plain meaning |
|----------|--------|---------------|
| Up, flat or down? | 39.8% right, against 37.3% for always giving the most common answer | A small edge, from spotting flat weeks |
| Up or down only? | AUC 0.48 | No better than a coin toss, and the app says so |
| How big a move? | R² 0.22 against the share's own average | Real skill. This is the figure the app leads with |
| Does the move stay inside the expected size? | 62% of the time | The app says "about 6 times in 10" |

Direction uses logistic regression and size uses ridge regression.

## Known limits

- **Prices run 31 days behind, on purpose.** Indian rules set a 30-day lag for educational use of price data.
- **Blind Replay can be cheated.** Someone determined could match a chart to public price history. Community calls can be looked up the same way, so they do not count towards the Mentor badge.
- **Pseudonyms are thin.** Trades in the feed carry a pseudonym, but a trade and a signed community call on the same share at the same time could be matched to one person.
- **Past splits and bonus issues are not applied to holdings.** If a share splits after you buy it, your average cost is not adjusted.
- **News is often empty.** The free news plan reaches back about as far as the 31-day lag.
- **FinBot has not been tested against the live Gemini service.** Without a key it says it cannot answer.
- **Scheduled jobs need Redis and an awake server.** On a sleeping free host, call results and signals wait for the next visit.

## Stack

| Layer | Technology |
|-------|------------|
| **Frontend** | React 19, Vite, Tailwind CSS 4, **TradingView Lightweight Charts**, Recharts, Socket.IO client, Zustand |
| **Core API** | Node.js **22+**, Express 5, Prisma 5, PostgreSQL + pgvector, Bull/Redis, Socket.IO |
| **ML service** | Flask, logistic regression (direction) and ridge regression (expected swing), scikit-learn for training |
| **Gen-AI service** | FastAPI, Google Gemini |
| **Local infra** | Docker Compose, Nginx reverse proxy |
| **Production** | Vercel (SPA), Render (API + ML + Gen-AI), managed Postgres + Redis |

## Repository layout

```
├── client/           React SPA (Vercel) — landing, dashboard, Tribe, forum, charts
├── server/           Core API, Prisma, Bull workers, Socket.IO
├── ml-service/       Model inference + training
├── gen-ai-service/   FinBot, news summaries
├── nginx/            Local gateway (:9999)
├── docs/             Deploy guide, ER diagram and user flows, images
└── docker-compose.yml
```

## Quick start (Docker)

### Prerequisites

- Docker and Docker Compose
- Node.js **22+** (only if you run services outside Docker)

### 1. Environment files

```bash
cp server/.env.example server/.env
cp ml-service/.env.example ml-service/.env
cp gen-ai-service/.env.example gen-ai-service/.env
cp client/.env.example client/.env
```

Minimum for local Docker:

| File | Required |
|------|----------|
| `server/.env` | `JWT_SECRET` (64+ random chars), `DATABASE_URL` is set by Compose |
| `gen-ai-service/.env` | `GEMINI_API_KEY` for real FinBot replies (without it FinBot says it cannot answer) |

Optional: `NEWSAPI_KEY`, `SENDGRID_API_KEY` on the server.

**The market runs 31 days behind.** Indian rules set a 30-day lag for educational use of price data, so the app never fetches, stores or shows a price newer than 31 days ago (IST). Daily bars come from Yahoo Finance at server start and at 01:00 IST.

### 2. Start the stack

```bash
docker compose up --build
```

First boot can take a few minutes (ML image may install NLP extras via `INSTALL_NLP=true`).

### 3. Seed the database

```bash
docker exec finsocial_core_api npm run seed
```

Creates demo users, ~25 NSE stocks, Tribe channels, forum Q&A, and leaderboard snapshots. Signals come from the model at the first refresh.

**Demo login:** `vikram@demo.com` / `Demo@1234` (Verified Trader)

### 4. Import real price history (recommended)

Charts, Hindsight, and ML training need Yahoo OHLCV — not the synthetic prices in seed metadata alone:

```bash
docker exec finsocial_core_api npm run import-history
```

Takes a few minutes for all tickers.

### 5. Open the app

| Service | URL |
|---------|-----|
| **App (via Nginx)** | http://localhost:9999 |
| **API** | http://localhost:9999/api |

---

## Architecture

### Local (Docker Compose)

```
Browser → Nginx :9999
  /api/       → core-api (Express)     ← Postgres, Redis
  /socket.io/ → core-api
  /           → React static build

core-api → ml-service (Flask), gen-ai-service (FastAPI)   (not exposed through Nginx)
```

### Production (split hosting)

```
Browser → Vercel (SPA)
            ├─ /api/*  → Render core-api (HTTP rewrite)
            └─ Socket.IO → Render core-api directly (VITE_BACKEND_URL)

Render: core-api, ml-service, gen-ai-service
        Postgres + Redis add-ons
```

**Important:** Vercel cannot proxy WebSockets. Set `VITE_BACKEND_URL` on Vercel to `https://finsocial-core-api-latest.onrender.com` (or your Render API origin). See `client/.env.example`.

More detail: [docs/DATABASE_ER_AND_USER_FLOW.md](docs/DATABASE_ER_AND_USER_FLOW.md)

---

## Development without Docker

```bash
# Terminal 1 — Postgres + Redis (or use Compose for only those services)
docker compose up postgres redis

# Terminal 2 — API
cd server && npm ci && node prisma/migrate.js && npm run dev

# Terminal 3 — ML
cd ml-service && pip install -r requirements.txt && python app.py

# Terminal 4 — Gen-AI
cd gen-ai-service && pip install -r requirements.txt && python app.py

# Terminal 5 — Client
cd client && npm ci && npm run dev
```

Point `client/.env` `VITE_DEV_BACKEND` at `http://localhost:5000` or the Nginx URL.

---

## Retrain the models

Uses real `StockHistory` from Postgres. The committed `ml-service/models/model.json` is what the service loads; nothing trains at build time.

```bash
cd server
npm run seed
npm run import-history

cd ../ml-service
pip install -r requirements.txt
DATABASE_URL="postgresql://..." python3 train_model.py
```

This rewrites `models/model.json` and `models/metrics.json`. Redeploy **ml-service** and check `GET /health` for `model_loaded: true` and the new `model_version`.

---

## Testing & CI

GitHub Actions on `main` / PRs: server Jest, client ESLint + Vitest, ML/Gen-AI pytest, optional Docker build.

```bash
cd server && npm test
cd client && npm run lint && npm test
cd ml-service && pytest -v
cd gen-ai-service && pytest -v
```

---

## Production deployment

**Merging to `main` deploys.** Upgrading a database made by an older version changes its data, and rolling back needs care. Follow [docs/DEPLOY.md](docs/DEPLOY.md) step by step; the notes below are only a summary.

### Render — core-api

- **Build:** `cd server && npm ci && npx prisma generate`
- **Start:** `cd server && sh entrypoint.sh` (database migrations, tribe channel bootstrap, then `node server.js`; a failed migration stops the boot)
- **Add-ons:** Postgres, Redis

### Render — ml-service

- Uses `requirements-render.txt` and the committed `models/model.json` for **512MB** instances.
- Set `DISABLE_FINBERT=1` (default in slim Dockerfile). Use `INSTALL_NLP=true` only on larger instances or local Compose.
- Env: `DATABASE_URL`

### Render — gen-ai-service

- Env: `GEMINI_API_KEY`, optional `GEMINI_MODEL`

### Vercel — client

- **Root directory:** `client` (project setting — not `client/client`).
- **Env:** `VITE_BACKEND_URL` = `https://finsocial-core-api-latest.onrender.com` (for Socket.IO).
- `vercel.json` rewrites `/api/*` to the same Render host.

### Post-deploy checklist

1. Run **`npm run import-history`** against production DB (Render shell or one-off job).
2. Run **`python ml-service/walk_forward.py --write`** once, so Blind Replay can show the model's call.
3. Set env vars below on each service.
4. Do not seed production: `npm run seed` creates demo accounts with a public password and refuses when `NODE_ENV=production`. `entrypoint.sh` creates the Tribe channels but no stocks.

### GitHub Actions secrets (optional CD)

| Secret | Purpose |
|--------|---------|
| `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | Deploy client |
| `RENDER_API_KEY` | Render deploy hook (all backend services) |
| `RENDER_SERVICE_ID_API` | core-api service ID |
| `RENDER_SERVICE_ID_ML` | ml-service service ID |
| `RENDER_SERVICE_ID_GENAI` | gen-ai-service service ID |

---

## Environment variables (production)

### core-api (`server/.env`)

| Variable | Required | Notes |
|----------|----------|--------|
| `DATABASE_URL` | Yes | Postgres connection string |
| `JWT_SECRET` | Yes | 64+ char random string |
| `REDIS_URL` | Yes | Bull queues + workers |
| `CORS_ORIGIN` | Yes | `https://fin-social-eight.vercel.app` (comma-separated if several) |
| `ML_SERVICE_URL` | Yes | Public Render ML URL |
| `GEN_AI_SERVICE_URL` | Yes | Public Render Gen-AI URL (not `localhost`); FinBot proxy |
| `NEWSAPI_KEY` | Optional | Headlines for the market date. NewsAPI's free plan is for development only and reaches back about a month, so it may return none |
| `METRICS_TOKEN` | No | `GET /metrics` needs it as a bearer token; unset, the route returns 404. |
| `INTERNAL_SERVICE_KEY` | Recommended | Same value on core-api, gen-ai and ml. Set it on core-api first, then the two services; while unset on a service, its POST routes are open. |

### gen-ai-service

| Variable | Required |
|----------|----------|
| `GEMINI_API_KEY` | Yes for real AI |
| `INTERNAL_SERVICE_KEY` | Recommended (see core-api) |
| `GEMINI_MODEL` | Primary model (default `gemini-3-flash-preview`) |
| `GEMINI_MODEL_FALLBACKS` | Comma-separated backup (default `gemini-3.1-flash-lite`) |

### ml-service

| Variable | Required | Notes |
|----------|----------|-------|
| `DATABASE_URL` | Yes | For DB-backed feature engineering and training |
| `DISABLE_FINBERT` | No | Set `1` on 512MB Render instances. |
| `INTERNAL_SERVICE_KEY` | Recommended | Same value as on core-api. |

### Vercel client

| Variable | Required |
|----------|----------|
| `VITE_BACKEND_URL` | Yes — Render API origin for WebSockets |

See each service’s `.env.example` for the full list.

---

## Troubleshooting

| Symptom | Likely fix |
|---------|------------|
| Login 500 with `CORS_ORIGIN=*` | Deploy latest API (`corsOrigins` reflects browser origin). |
| Tribe stuck on “Loading” | Ensure `entrypoint.sh` ran; channels auto-created on startup. |
| FinBot generic / 503 | Set `GEN_AI_SERVICE_URL` on API and `GEMINI_API_KEY` on gen-ai. |
| FinBot preview model fails | Set `GEMINI_MODEL_FALLBACKS=gemini-3.1-flash-lite` on gen-ai; check `/health` → `gemini_model_chain`. |
| Signals never update | Redis + core-api workers running; `ML_SERVICE_URL` reachable. |
| Socket.IO fails on Vercel | Set `VITE_BACKEND_URL` to Render API; do not rely on `/socket.io` rewrite. |
| Charts flat / Hindsight empty | Run `npm run import-history`. |
| Leaderboard click does nothing | Hard refresh once (stale dashboard cache); ensure API returns `userId` on each row; client links use `userId` or `user.id`. |
| Profile holding opens stock list only | Restart core-api after profile API change; holdings need `stock.ticker` (fallback: `displayTicker.NS`). |
| Wrong password sends you to landing | Deploy latest client (`skipAuthRedirect` on `/auth/login` and `/auth/register`). |
| Logout lands on `/auth` | Deploy latest client — logout and protected-route redirect go to `/`. |

---

## Acknowledgments & third-party credits

### TradingView — Lightweight Charts

**Market and stock charts** in the FinSocial dashboard (and related OHLC visualizations) are built with **[TradingView Lightweight Charts™](https://www.tradingview.com/lightweight-charts/)** ([`lightweight-charts`](https://www.npmjs.com/package/lightweight-charts) on npm).

Copyright © [TradingView, Inc.](https://www.tradingview.com/)  
Licensed under the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0).

FinSocial is not affiliated with, sponsored by, or endorsed by TradingView. TradingView and Lightweight Charts are trademarks of TradingView, Inc.

### Other notable libraries

- [React](https://react.dev/), [Vite](https://vitejs.dev/), [Tailwind CSS](https://tailwindcss.com/)
- [Inter](https://github.com/rsms/inter) and [Archivo](https://github.com/Omnibus-Type/Archivo) fonts, SIL Open Font License (copies in `client/public/fonts/`)
- [Recharts](https://recharts.org/) — portfolio analytics charts
- [Socket.IO](https://socket.io/) — real-time Tribe and notifications
- Market data via [Yahoo Finance](https://finance.yahoo.com/)

---

## License

ISC (per package manifests). Third-party components are subject to their own licenses (see **Acknowledgments** above).

Built as a hackathon / portfolio demo — **not financial advice.**
