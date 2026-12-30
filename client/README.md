# FinSocial client

React 19 and Vite single-page app. It needs the API in `../server` to do anything beyond the landing page round.

## Run

```bash
npm ci
cp .env.example .env
npm run dev      # http://localhost:5173
npm test
npm run lint
npm run build
```

`.env.example` explains the three variables. The dev server proxies `/api` and `/socket.io` to `VITE_DEV_BACKEND`.

## Pages

| Path | Page |
|------|------|
| `/` | Landing, with a playable practice round (public) |
| `/auth` | Sign up and sign in |
| `/app` | Home |
| `/app/replay` | Blind Replay |
| `/app/stocks` | Stock list and detail (`?ticker=RELIANCE.NS`) |
| `/app/signals` | Community calls and model signals |
| `/app/portfolio` | Portfolio |
| `/app/forum`, `/app/forum/:id` | Questions and answers |
| `/app/tribe` | Chat rooms |
| `/app/hindsight` | What a past trade would have done |
| `/app/profile/:userId` | Profile |

Signed-out visits to `/app` pages go to `/`.

## Deploy

See [docs/DEPLOY.md](../docs/DEPLOY.md). `vercel.json` sends `/api` to the API host named in it and every other path to `index.html`.

## Credits

Price charts use [TradingView Lightweight Charts](https://www.tradingview.com/lightweight-charts/).
