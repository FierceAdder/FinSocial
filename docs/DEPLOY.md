# Deploy

For upgrading the hosted copy in place: the database stays. Follow the steps in order.

"Rehearsed" means it was run on a throwaway Postgres 16 with a database built from the old schema. Nothing was run against Render, Vercel or GitHub, so every dashboard setting is marked **check this in the dashboard**.

Placeholders: `<site>` is the Vercel address, `<api>`, `<ml>` and `<ai>` are the three Render addresses, all with `https://`.

## Read this first

1. **Merging to `main` deploys.** `.github/workflows/deploy.yml` runs the tests, pushes images, then deploys the client and all three Render services at the same time (a service is skipped if its GitHub secrets are missing). Do steps 1 to 3 before you merge. Also check in the dashboard whether Render or Vercel deploy on push by themselves.
2. **The upgrade changes and removes data.** Old live price history, old signals and old "verified" badges go (list in step 4).
3. **The old server code must not start against the new database with its normal start command.** See Rollback.

## 1. Note what runs now

1. Write down the commit on `main` (`git rev-parse origin/main`) and the image each Render service runs (**check this in the dashboard**). The workflow tags images with the commit id, so you can go back to them.
2. Note the current Vercel production deployment.

## 2. Back up, and test the backup

Use `pg_dump` from version 16 or newer, never older than the server. These commands run it from a Docker image.

1. Put the database's external connection string in a variable without saving it in shell history (**check this in the dashboard** for the string):
   ```bash
   read -rs DB_URL    # paste, press Enter
   export DB_URL
   mkdir -p ~/finsocial-backup && cd ~/finsocial-backup
   ```
2. Check the server version. If it is 17 or newer, use the matching `pgvector/pgvector:pg17` (or higher) image everywhere below.
   ```bash
   docker run --rm -e DB_URL pgvector/pgvector:pg16 sh -c 'psql "$DB_URL" -Atc "show server_version"'
   ```
3. Dump:
   ```bash
   docker run --rm -e DB_URL -v "$PWD":/backup pgvector/pgvector:pg16 \
     sh -c 'pg_dump "$DB_URL" -Fc --no-owner --no-acl -f /backup/before.dump'
   ```
4. Restore it into a throwaway database. Expected: `restore exit 0`.
   ```bash
   docker run -d --rm --name restore-check -e POSTGRES_PASSWORD=check -v "$PWD":/backup pgvector/pgvector:pg16
   sleep 10
   docker exec restore-check pg_restore -U postgres -d postgres --no-owner --no-acl --single-transaction --exit-on-error /backup/before.dump; echo "restore exit $?"
   ```
5. Compare row counts. The two outputs must be the same.
   ```bash
   cat > count.sql <<'SQL'
   select 'User', count(*) from "User" union all select 'Trade', count(*) from "Trade" union all select 'PortfolioHolding', count(*) from "PortfolioHolding" union all select 'StockHistory', count(*) from "StockHistory" union all select 'ForumQuestion', count(*) from "ForumQuestion" union all select 'ChatMessage', count(*) from "ChatMessage" order by 1;
   SQL
   docker exec -i restore-check psql -U postgres -d postgres -At < count.sql
   docker run --rm -i -e DB_URL pgvector/pgvector:pg16 sh -c 'psql "$DB_URL" -At' < count.sql
   docker stop restore-check
   ```
6. Keep `before.dump` somewhere safe. It holds user data.

## 3. Set environment variables

Set these **before** merging. Changing a variable may redeploy the old code, which is fine at this point. **Check this in the dashboard.**

**Do not set `INTERNAL_SERVICE_KEY` on ml-service or gen-ai-service yet** (step 5).

Make each secret with `openssl rand -hex 32`.

### core-api (Render)

| Name | What it is for | Needed? | Without it |
|------|----------------|---------|------------|
| `DATABASE_URL` | Postgres | Required, keep the current value | Server does not start |
| `JWT_SECRET` | Signs logins and feed labels | Required, **keep the current value** | Server does not start. A new value signs everyone out |
| `CORS_ORIGIN` | Exactly `<site>`, no trailing slash, comma separated if several | Required | Defaults to `http://localhost:5173`, and browser requests from `<site>` fail with status 500 |
| `REDIS_URL` | Background jobs | Required in practice | Server starts, but no signals, news or leaderboard |
| `ML_SERVICE_URL` | `<ml>` | Required | Looks on localhost: no signals, all news marked neutral, no optimiser |
| `GEN_AI_SERVICE_URL` | `<ai>` | Required | Looks on localhost: FinBot and news summaries fail |
| `INTERNAL_SERVICE_KEY` | Shared key sent to ml and gen-ai. New secret | Required | ml and gen-ai stay open to anyone |
| `NODE_ENV` | Set to `production` | Required | Plain-text logs, and the demo seed is allowed to run |
| `NEWSAPI_KEY` | Market news | Optional | No news |
| `SENDGRID_API_KEY` | Email copies of notifications. The sender address is fixed in `server/src/jobs/workers.js` and SendGrid must accept it | Optional | In-app notifications only |
| `METRICS_TOKEN` | Protects `/metrics`. New secret | Optional | `/metrics` answers 404 |
| `LOG_LEVEL` | Log detail | Optional | `info` |
| `FINBOT_LOUNGE_WAIT_MS` | Delay before FinBot answers in the Lounge | Optional | 120000 (2 minutes) |
| `PORT` | Listening port | Leave as it is | 5000 |

`ML_SERVICE_HOST`, `ML_SERVICE_PORT`, `GEN_AI_SERVICE_HOST`, `GEN_AI_SERVICE_PORT`, `REDIS_HOST` and `REDIS_PORT` are for local and Docker use. The URL variables replace them.

Do **not** run `npm run seed` against this database. It creates demo accounts with a public password.

### ml-service (Render)

| Name | What it is for | Needed? | Without it |
|------|----------------|---------|------------|
| `DATABASE_URL` | The same database as core-api. **The new version reads prices only from here**, so add it if it is missing | Required | No signals, no optimiser |
| `INTERNAL_SERVICE_KEY` | Same value as core-api. Add in step 5 | Required | Anyone can call it |
| `DISABLE_FINBERT` | Already `1` in the Docker image | Optional | Keep it on a small instance |
| `RISK_FREE_RATE` | Used by the optimiser | Optional | 0.06 |

### gen-ai-service (Render)

| Name | What it is for | Needed? | Without it |
|------|----------------|---------|------------|
| `GEMINI_API_KEY` | From Google AI Studio (`GOOGLE_API_KEY` also works) | Required for FinBot | AI routes answer 503 |
| `INTERNAL_SERVICE_KEY` | Same value as core-api. Add in step 5 | Required | Anyone can spend your Gemini quota |
| `GEMINI_MODEL` | First model | Optional | `gemini-3-flash-preview` |
| `GEMINI_MODEL_FALLBACKS` | Next models, comma separated | Optional | `gemini-3.1-flash-lite` |

Leave any old variables (such as `DATABASE_URL` here) until you no longer need to roll back.

### Client (Vercel project settings)

| Name | What it is for | Needed? | Without it |
|------|----------------|---------|------------|
| `VITE_BACKEND_URL` | `<api>`, for the chat socket | Required | Live chat cannot connect (Vercel cannot proxy WebSockets) |
| `VITE_API_BASE` | Leave unset | Optional | `/api`, forwarded by `vercel.json` |

`client/vercel.json` names the API host in its `/api` rewrite. Change it in the code if `<api>` is different. The workflow expects the Vercel Root Directory to be `client` (**check this in the dashboard**).

## 4. Deploy, and migrate the database

1. On core-api, **check in the dashboard**: exactly one instance for the first boot, the start command is the image's own (`sh entrypoint.sh`), and the health check path is `/api/health` if you use one.
2. Merge to `main`. If the workflow secrets are not set, deploy by hand in this order: core-api, ml-service, gen-ai-service, client.
3. Watch the core-api log. At boot, `entrypoint.sh` runs `prisma/migrate.js`. It sees a database made by the old `prisma db push`, records the baseline as already applied, then applies the rest. Rehearsed output, shortened:
   ```
   Existing database without migration history. Recording the baseline as applied...
   Migration 20261230000000_baseline marked as applied.
   Applying migration `20261230000001_add_lookup_indexes`
   ...
   All migrations have been successfully applied.
   ```
   Then `Starting server...`, `Core API Server running on port ...` and, about half a minute later, `[MarketSync] Done` (rehearsed: `"priced":25,"failed":0`). The number of migrations is the number of folders in `server/prisma/migrations`. A later boot says `No pending migrations to apply.`
4. If the log says `Migration failed`, go to "A migration failed".

What the upgrade does to existing data:

- Price rows on the same day are merged into one (the one with the higher volume stays).
- Price rows newer than the market date (31 days ago) are deleted, and each stock's history is replaced by a fresh download from Yahoo.
- Shown prices become 31 days old, so existing holdings change value.
- Old signals are deleted and price alerts restart from the new price.
- The old return-based leaderboard is replaced. A player appears after 20 Blind Replay calls.
- "Verified" badges are removed from everyone who has not earned the Mentor badge (100 calls, and clearly better than always giving the most common answer).
- Users, trades, holdings, balances, posts and chat messages are kept.

If `[MarketSync] Stock failed` appears for every stock, Yahoo may be refusing the host. Run the import from your own computer, with a local Redis or none (not rehearsed):

```bash
cd server && npm ci && npx prisma generate
DATABASE_URL="$DB_URL" npm run import-history
```

## 5. Turn on the internal key

The callers have the key first, so there is no outage.

1. Wait until the new core-api is live.
2. Add `INTERNAL_SERVICE_KEY` to ml-service and let it redeploy.
3. Add it to gen-ai-service.
4. Check (both rehearsed):
   ```bash
   curl -s -w " %{http_code}\n" -X POST <ml>/predict -H 'Content-Type: application/json' -d '{}'
   curl -s -w " %{http_code}\n" -X POST <ai>/chat -H 'Content-Type: application/json' -d '{}'
   ```
   Expected both times: `{"error":"Unauthorized"} 401`.

## 6. Fill in signals and the model's past calls

1. Wake ml-service (`curl <ml>/health`), then restart core-api once (**check this in the dashboard**). Signals are refreshed after a price sync, at most once successfully per market date, so a refresh that only partly worked may have to wait for the next day.
2. Store the model's past predictions. Blind Replay shows "the model's call" only for dates stored here. Run it once, after the price sync, from the repository root with Python 3.10 to 3.12:
   ```bash
   python3 -m venv ~/finsocial-venv
   ~/finsocial-venv/bin/pip install -r ml-service/requirements-render.txt
   DATABASE_URL="$DB_URL" ~/finsocial-venv/bin/python ml-service/walk_forward.py --write
   ```
   It prints scores, then (rehearsed) `Stored 42625 out-of-fold predictions for logit-ridge-20261119`. Your count and date may differ. Over the internet it can take longer than on a local database.

## 7. Check

| Command | Expected |
|---------|----------|
| `curl -s <api>/api/health` | `{"status":"ok","service":"finsocial-core-api"}` |
| `curl -s <api>/api/market` | `{"date":"YYYY-MM-DD","lagDays":31}`, the date 31 days before today in India |
| `curl -s <api>/api/stocks/RELIANCE.NS` | A price, and `lastUpdated` not after that date |
| `curl -s <api>/api/feed/signals` | `"stats":{"total":25,...}`. `total` 0 means step 6.1 has not worked yet |
| `curl -s <ml>/health` | `"model_loaded":true` and `"database_connected":true` |
| `curl -s <ai>/health` | `"llm_ready":true` (the key was accepted at startup, not that Gemini answers) |
| `curl -s -o /dev/null -w "%{http_code}\n" <api>/metrics` | `404` |
| `curl -s -o /dev/null -w "%{http_code}\n" -H "Authorization: Bearer $METRICS_TOKEN" <api>/metrics` | `200`, if you set the token |
| `curl -s -o /dev/null -w "%{http_code}\n" -H "Origin: <site>" <api>/api/health` | `200`. `500` means `CORS_ORIGIN` is wrong |
| `curl -s -H "Origin: <site>" "<api>/socket.io/?EIO=4&transport=polling"` | Text starting `0{"sid":` |
| `curl -s <site>/api/health` | The same as the first row (the Vercel rewrite) |
| `curl -s -o /dev/null -w "%{http_code}\n" <site>/app/portfolio` | `200` |

Then in a browser: play the landing round, sign up, play a Blind Replay round (the reveal should show the model's call for most rounds), make a trade, send a chat message, and ask FinBot one question.

## Rollback

Both ways start the same:

1. Remove `INTERNAL_SERVICE_KEY` from ml-service and gen-ai-service. The old core-api sends no key.
2. Know the risk: the old start script runs `prisma db push`, which makes the database match the **old** schema. Rehearsed on an upgraded database:
   - New columns or tables with data in them: it refuses (`We found changes that cannot be executed`) and the old server does not start.
   - New tables still empty: it **drops them without asking** and keeps the migration history. A later upgrade then says `No pending migrations` and the app breaks on the missing tables. If this happened, restore from the backup.

### A. Code only (keeps everything written since the upgrade)

1. On core-api, **first** override the start command with `node server.js`, so that `prisma db push` never runs (**check this in the dashboard**). If you cannot override it, use B.
2. Deploy the old images (step 1) for all three services, and promote the old Vercel deployment (**check this in the dashboard**). Do not revert on `main` before the override is in place: the workflow would deploy the old start script.
3. Expected: the old app runs on the upgraded database. Rehearsed for startup, health, stocks, signals and leaderboard only. It shows live prices again, and the removed data does not come back.
4. Before upgrading again, remove the override.

### B. Code and database (loses everything written since the backup)

1. Suspend core-api so nothing writes, and so the old start script cannot run yet (**check this in the dashboard**).
2. Restore. `DROP SCHEMA` deletes the whole database content, so check that `before.dump` exists and that step 2.4 passed.
   ```bash
   cd ~/finsocial-backup
   docker run --rm -e DB_URL -v "$PWD":/backup pgvector/pgvector:pg16 sh -c '
     psql "$DB_URL" -v ON_ERROR_STOP=1 -c "DROP SCHEMA public CASCADE" -c "CREATE SCHEMA public" &&
     pg_restore --no-owner --no-acl --single-transaction --exit-on-error -d "$DB_URL" /backup/before.dump'
   ```
   Rehearsed as the database owner. If the host does not allow dropping the schema, create an empty database, restore into it, and point `DATABASE_URL` of core-api and ml-service there (**check this in the dashboard**).
3. Run the count query from step 2.5 again.
4. Deploy the old images and the old Vercel deployment, with the normal start command, and resume.

## A migration failed

The server exits and does not start. `migrate.js` itself drops and resets nothing. **Suspend core-api while you fix it** (**check this in the dashboard**): if the host restarts the old version, its `prisma db push` changes the half-upgraded database.

1. Read the log. The first failure shows `Error: P3018`, the migration name and the database error. Later boots show `Error: P3009`. Earlier migrations stay applied. In the rehearsal the failed one left nothing behind, but check.
2. From your computer (`cd server && npm ci`), see where it stands:
   ```bash
   DATABASE_URL="$DB_URL" npx prisma migrate status
   ```
3. Open `server/prisma/migrations/<name>/migration.sql` and see which of its changes exist in the database. Then use **one** of these:
   - **None of them** (the usual case): fix the cause shown in the error, then
     ```bash
     DATABASE_URL="$DB_URL" npx prisma migrate resolve --rolled-back <name>
     ```
     The next deploy runs it again.
   - **All of them** (for example you ran the SQL by hand, or `column ... already exists` and every other statement is there too):
     ```bash
     DATABASE_URL="$DB_URL" npx prisma migrate resolve --applied <name>
     ```
     Prisma will never run it. Do not use this if you are not sure.
   - **Some of them**: run the missing statements by hand, then `--applied`. Or restore (Rollback B).
4. Deploy again. Both commands were rehearsed.

Two other messages come from `migrate.js` before it changes anything: `Database has only some app tables` and `Database is missing columns`. The database is older or different from what is expected. Add what is listed by hand, or ask for help, then deploy again.

## What stays limited

- A free host sleeps when idle (about 15 minutes). The first visit can take a minute, and scheduled jobs do not run while it sleeps. **Check this in the dashboard** for your plan, and whether a free database or Redis expires.
- Prices run 31 days behind the market, on purpose.
- News may stay empty: the app asks NewsAPI for the week ending at the market date, and the free plan reaches back only about a month.
- FinBot needs a Gemini key. It has never been tested against the real Gemini service, so try it after deploying.
- Signals appear only after the first successful refresh, and the model's call in Blind Replay only after step 6.2. The stored predictions stop at the date you ran it; run it again now and then.
- The AI limit (20 requests per user per hour) is counted in memory, so it resets on restart.
- On the small image, news sentiment comes from keywords, not FinBERT.
