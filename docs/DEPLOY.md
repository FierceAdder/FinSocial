# Deploy

For upgrading the hosted copy in place: the database stays. Follow the steps in order.

"Rehearsed" means it was run on a throwaway Postgres 16 with a database built from the old schema. Nothing was run against Render, Vercel or GitHub, so every dashboard setting is marked **check this in the dashboard**.

In the tables, `<site>` is the Vercel address and `<api>`, `<ml>` and `<ai>` are the three Render addresses, all with `https://`. The commands use the shell variables `SITE`, `API`, `ML` and `AI` instead (step 7). The commands are for zsh or bash. Each block says which folder it runs in.

## Read this first

1. **Merging to `main` deploys.** `.github/workflows/deploy.yml` runs the tests, pushes images, then deploys the client and all three Render services at the same time (a service is skipped if its GitHub secrets are missing). Do steps 1 to 3 before you merge, with the backup (step 3) last. Also check in the dashboard whether Render or Vercel deploy on push by themselves.
2. **The upgrade changes and removes data.** Old live price history, old signals and old "verified" badges go (list in step 4).
3. **The old server code must not start against the new database with its normal start command.** See Rollback.

## 1. Note what runs now

1. Write down the commit on `main`. From the repository root:

```bash
git fetch origin && git rev-parse origin/main
```

2. Write down the image (or, if Render builds from the repository, the commit) that each of the three Render services runs (**check this in the dashboard**). The workflow tags images with the commit id, so you can go back to them.
3. Write down each service's start command, and note the current Vercel production deployment.

## 2. Set environment variables

Set these **before** merging. Changing a variable may redeploy the old code, which is fine at this point. **Check this in the dashboard.**

**Do not set `INTERNAL_SERVICE_KEY` on ml-service or gen-ai-service yet** (step 5).

Make each secret with this command (any folder):

```bash
openssl rand -hex 32
```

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

## 3. Back up, right before you merge

Do this last, just before step 4, so that little is written after the backup.

Once step 3.4 has started, **never delete, rename over or overwrite `before.dump`**. It is your only copy of the old database. The dump command below refuses to replace it.

3.1. Make the backup folder and enter the database's external connection string (**check this in the dashboard** for the string). Paste it after the second command and press Enter. It is not shown or saved in history. A new terminal forgets it, so enter it again there.

```bash
mkdir -p ~/finsocial-backup && cd ~/finsocial-backup
read -rs DB_URL
export DB_URL
```

3.2. Check the server version (any folder). If it is 17 or newer, use `pgvector/pgvector:pg17` (or higher) everywhere below.

```bash
docker run --rm -e DB_URL pgvector/pgvector:pg16 sh -c 'psql "$DB_URL" -Atc "show server_version"'
```

3.3. Dump. In `~/finsocial-backup`. Expected: `dump saved`. It writes a temporary file and renames it only when `pg_dump` succeeds.

```bash
cd ~/finsocial-backup
docker run --rm -e DB_URL -v "$PWD":/backup pgvector/pgvector:pg16 sh -c 'test -n "$DB_URL" && test ! -e /backup/before.dump && pg_dump "$DB_URL" -Fc --no-owner --no-acl -f /backup/before.dump.part && mv /backup/before.dump.part /backup/before.dump' && echo "dump saved" || echo "NO new dump was written"
```

`NO new dump was written` means `DB_URL` is empty, `before.dump` already exists, or `pg_dump` failed.

3.4. Restore it into a throwaway database. In `~/finsocial-backup`. Expected: `restore exit 0`.

```bash
cd ~/finsocial-backup
docker run -d --rm --name finsocial-restore-check -e POSTGRES_PASSWORD=check -v "$PWD":/backup pgvector/pgvector:pg16
until docker exec finsocial-restore-check pg_isready -h 127.0.0.1 -U postgres; do sleep 1; done
docker exec finsocial-restore-check pg_restore -U postgres -d postgres --no-owner --no-acl --single-transaction --exit-on-error /backup/before.dump; echo "restore exit $?"
```

3.5. Compare row counts. In `~/finsocial-backup`. Expected: `counts match`.

```bash
cd ~/finsocial-backup
cat > count.sql <<'SQL'
select 'User', count(*) from "User" union all select 'Trade', count(*) from "Trade" union all select 'PortfolioHolding', count(*) from "PortfolioHolding" union all select 'StockHistory', count(*) from "StockHistory" union all select 'ForumQuestion', count(*) from "ForumQuestion" union all select 'ChatMessage', count(*) from "ChatMessage" order by 1;
SQL
docker exec -i finsocial-restore-check psql -U postgres -d postgres -At < count.sql > dump-counts.part && mv dump-counts.part dump-counts.txt
docker run --rm -i -e DB_URL pgvector/pgvector:pg16 sh -c 'psql "$DB_URL" -At' < count.sql > live-counts.part && mv live-counts.part live-counts.txt
diff dump-counts.txt live-counts.txt && echo "counts match"
docker stop finsocial-restore-check
```

If the live numbers differ, people used the app, or a price job ran, after the dump. Suspend core-api (**check this in the dashboard**) and repeat 3.3 to 3.5 with `before.dump` replaced by `before-2.dump` in 3.3 and 3.4. Keep both files, use `before-2.dump` in Rollback B, and resume core-api just before you merge.

3.6. Keep a second copy somewhere else (another disk or private storage). It holds user data. In `~/finsocial-backup`:

```bash
cd ~/finsocial-backup
chmod 400 before.dump
cp -n before.dump ~/finsocial-before-copy.dump
```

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
- Stored market cap and P/E values are cleared. The new version does not show them, because they came from live quotes.
- The old return-based leaderboard is replaced. A player appears after 20 Blind Replay calls.
- "Verified" badges are removed from everyone who has not earned the Mentor badge (100 calls, and clearly better than always giving the most common answer).
- Users, trades, holdings, balances, posts and chat messages are kept.

If `[MarketSync] Stock failed` appears for every stock, Yahoo may be refusing the host. Run the import from your own computer, with a local Redis or none (not rehearsed):

From the repository root:

```bash
cd server
npm ci && npx prisma generate
DATABASE_URL="$DB_URL" npm run import-history
cd ..
```

## 5. Turn on the internal key

The callers have the key first, so there is no outage.

1. Wait until the new core-api is live.
2. Add `INTERNAL_SERVICE_KEY` to ml-service and let it redeploy.
3. Add it to gen-ai-service.
4. Check (both rehearsed). Any folder, with `ML` and `AI` set as in step 7:

```bash
curl -s -w " %{http_code}\n" -X POST "$ML/predict" -H 'Content-Type: application/json' -d '{}'
curl -s -w " %{http_code}\n" -X POST "$AI/chat" -H 'Content-Type: application/json' -d '{}'
```

Expected both times: `{"error":"Unauthorized"} 401`.

## 6. Fill in signals and the model's past calls

1. Wake ml-service (`curl "$ML/health"`), then restart core-api once (**check this in the dashboard**). Signals are refreshed after a price sync, at most once successfully per market date, so a refresh that only partly worked may have to wait for the next day.
2. Store the model's past predictions. Blind Replay shows "the model's call" only for dates stored here. Run it once, after the price sync, from the repository root with Python 3.10 to 3.12:

```bash
python3 -m venv ~/finsocial-venv
~/finsocial-venv/bin/pip install -r ml-service/requirements-render.txt
DATABASE_URL="$DB_URL" ~/finsocial-venv/bin/python ml-service/walk_forward.py --write
```

It prints scores, then (rehearsed) `Stored 42625 out-of-fold predictions for logit-ridge-20261119`. Your count and date may differ. Over the internet it can take longer than on a local database.

## 7. Check

Set the four addresses first, with your own in place of the examples (any folder):

```bash
export SITE=https://your-site.example
export API=https://your-api.example
export ML=https://your-ml.example
export AI=https://your-ai.example
```

```bash
curl -s "$API/api/health"
curl -s "$API/api/market"
curl -s "$API/api/stocks/RELIANCE.NS"
curl -s "$API/api/feed/signals"
curl -s "$API/api/calls"
curl -s "$ML/health"
curl -s "$AI/health"
curl -s -o /dev/null -w "%{http_code}\n" "$API/metrics"
curl -s -o /dev/null -w "%{http_code}\n" -H "Origin: $SITE" "$API/api/health"
curl -s -H "Origin: $SITE" "$API/socket.io/?EIO=4&transport=polling"
curl -s "$SITE/api/health"
curl -s -o /dev/null -w "%{http_code}\n" "$SITE/app/portfolio"
```

Expected, in the same order:

1. `{"status":"ok","service":"finsocial-core-api"}`
2. `{"date":"YYYY-MM-DD","lagDays":31}`, the date 31 days before today in India.
3. A price, and `lastUpdated` not after that date.
4. `"stats":{"total":25,...}`. `total` 0 means step 6.1 has not worked yet.
5. `{"open":[],"scored":[],"consensus":[]}` until someone posts a call.
6. `"model_loaded":true` and `"database_connected":true`.
7. `"llm_ready":true` (the key was accepted at startup, not that Gemini answers).
8. `404`
9. `200`. `500` means `CORS_ORIGIN` is wrong.
10. Text starting `0{"sid":`.
11. The same as the first (the Vercel rewrite).
12. `200`

If you set `METRICS_TOKEN`, enter it after the first command and press Enter. Expected: `200`.

```bash
read -rs METRICS_TOKEN
curl -s -o /dev/null -w "%{http_code}\n" -H "Authorization: Bearer $METRICS_TOKEN" "$API/metrics"
```

Then in a browser:

1. Play the landing round and sign up. Home shows "Your first steps".
2. Play a Blind Replay round (the reveal should show the model's call for most rounds).
3. Open a stock, press Trade and buy one share in the popup.
4. Ask a question in the Beginner's Lounge and ask FinBot one question. Back on Home, the finished steps show as done, and the card goes when all three are done.
5. Open Signals, press "Post a call", and post a BUY with a reason of at least 20 characters.
6. Sign up a second account, open Signals and press "Back this call" on it.

## Rollback

Read the whole section before you start. The risk: the old start script runs `prisma db push`, which makes the database match the **old** schema. Rehearsed on an upgraded database:

- New columns or tables with data in them: it refuses (`We found changes that cannot be executed`) and the old server does not start.
- New tables still empty: it **drops them without asking** and keeps the migration history. A later upgrade then says `No pending migrations` and the app breaks on the missing tables. If this happened, use Rollback B.

So the old code gets the start command `node server.js` **before** it can start, and keeps it until the old database is back.

### First, for both ways

1. Turn off every automatic deploy (**check this in the dashboard**): disable the CI/CD workflow in the repository's Actions tab, and turn off auto deploy on the three Render services and on Vercel.
2. Remove `INTERNAL_SERVICE_KEY` from ml-service and gen-ai-service. The old core-api sends no key.
3. On core-api, set the start command to `node server.js` (**check this in the dashboard**). This is safe for the new code too: it only skips migrations. If you cannot set it, suspend core-api, point it at the old image from step 1 **while it is suspended**, do step 4 for the other services, and go to Rollback B step 3. Resume it only after the restore: the old start command is safe once the old database is back.
4. Point core-api at the old image from step 1, then ml-service and gen-ai-service, and promote the old Vercel deployment (**check this in the dashboard**).

**If Render builds from the repository** instead of running images, you cannot pick an image. Deploy the old commit by hand from each service (auto deploy still off). Set the start command to `node server.js` first, and check that the build command has `npx prisma generate` and no `prisma db push`.

### A. Code only (keeps everything written since the upgrade)

1. Wait until core-api is live, then check (any folder, `API` as in step 7):

```bash
curl -s "$API/api/health"
curl -s "$API/api/stocks/RELIANCE.NS"
```

Expected: the health line and a price. The old app runs on the upgraded database (rehearsed for startup, health, stocks, signals and leaderboard only). It shows live prices again, and the removed data does not come back.

2. **Keep `node server.js` for as long as old code runs on this database.** Do not put the normal start command back.
3. If you revert the merge on `main` (B steps 8 and 9), leave the start command as it is. Before upgrading again, remove the override.

### B. Code and database (loses everything written since the backup)

1. Do the four steps above and wait until the old core-api is live on `node server.js`.
2. Suspend core-api, so nothing writes (**check this in the dashboard**).
3. Take a copy of the database as it is now, so that nothing is lost for good. In `~/finsocial-backup`, with `DB_URL` entered as in step 3.1. Expected: `copy saved`.

```bash
cd ~/finsocial-backup
docker run --rm -e DB_URL -v "$PWD":/backup pgvector/pgvector:pg16 sh -c 'test -n "$DB_URL" && pg_dump "$DB_URL" -Fc --no-owner --no-acl -f "/backup/current-$(date +%Y%m%d-%H%M%S).dump"' && echo "copy saved" || echo "NO copy: stop here"
```

4. Restore. In `~/finsocial-backup`. Expected: `RESTORED`. **If you made `before-2.dump` in step 3.5, use it here:** replace `before.dump` with `before-2.dump` both times in the command. The command first reads the whole dump and checks that it is from before the upgrade. Then it empties the database and loads the dump in **one transaction**, so a failure leaves the database as it was (rehearsed). A long list of `NOTICE: drop cascades` lines is normal.

```bash
cd ~/finsocial-backup
docker run --rm -e DB_URL -v "$PWD":/backup pgvector/pgvector:pg16 sh -c 'test -n "$DB_URL" && pg_restore -l /backup/before.dump > /tmp/list && ! grep -q _prisma_migrations /tmp/list && pg_restore --no-owner --no-acl -f /tmp/restore.sql /backup/before.dump && psql "$DB_URL" -q -o /dev/null -v ON_ERROR_STOP=1 --single-transaction -c "DROP SCHEMA public CASCADE" -c "CREATE SCHEMA public" -f /tmp/restore.sql' && echo "RESTORED" || echo "NOT restored"
```

On `NOT restored`, read the error above it. No error above it means `DB_URL` is empty, or `before.dump` is missing or was taken after the upgrade. If it says you do not own the schema or may not create the `vector` extension, create an empty database, restore into it with `pg_restore`, and point `DATABASE_URL` of core-api and ml-service there (**check this in the dashboard**; not rehearsed).

5. Check the counts against the backup. In `~/finsocial-backup`. Expected: `counts match`.

```bash
cd ~/finsocial-backup
docker run --rm -i -e DB_URL pgvector/pgvector:pg16 sh -c 'psql "$DB_URL" -At' < count.sql > restored-counts.part && mv restored-counts.part restored-counts.txt
diff dump-counts.txt restored-counts.txt && echo "counts match"
```

6. Resume core-api, still on `node server.js`, and run the two checks from A step 1.
7. Now put the normal start command back (`sh entrypoint.sh`, or what you wrote down in step 1) and run the checks again. The old `prisma db push` finds a matching database.
8. Turn the CI/CD workflow back on (**check this in the dashboard**), but not yet the hosts' own auto deploy. A push made while the workflow is off builds nothing.
9. Revert the merge on `main`. From the repository root, with `MERGE` set to the id of the merge commit (for a squash merge, leave out `-m 1`):

```bash
git switch main && git pull
git revert -m 1 "$MERGE"
git push
```

10. Turn the hosts' automatic deploys back on. Keep core-api on the old image until a workflow run on the reverted `main` has built a new one: until then `latest` is still the new code.

## A migration failed

The server exits and does not start. `migrate.js` itself drops and resets nothing. **Suspend core-api while you fix it** (**check this in the dashboard**): if the host restarts the old version, its `prisma db push` changes the half-upgraded database.

1. Read the log. The first failure shows `Error: P3018`, the migration name and the database error. Later boots show `Error: P3009`. Earlier migrations stay applied. In the rehearsal the failed one left nothing behind, but check.
2. From your computer, see where it stands. From the repository root, with `DB_URL` entered as in step 3.1:

```bash
cd server
npm ci
DATABASE_URL="$DB_URL" npx prisma migrate status
```

3. Set `NAME` to the failed migration's folder name, open `server/prisma/migrations/$NAME/migration.sql` and see which of its changes exist in the database. Then use **one** of these:
   - **None of them** (the usual case): fix the cause shown in the error, then

```bash
DATABASE_URL="$DB_URL" npx prisma migrate resolve --rolled-back "$NAME"
```

     The next deploy runs it again.
   - **All of them** (for example you ran the SQL by hand, or `column ... already exists` and every other statement is there too):

```bash
DATABASE_URL="$DB_URL" npx prisma migrate resolve --applied "$NAME"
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
- Community calls get their result from a job that runs after a price sync: at each server start, and daily at 01:00 India time, which needs Redis and an awake server. On a sleeping host a result appears after the next wake-up.
- The AI limit (20 requests per user per hour) is counted in memory, so it resets on restart.
- On the small image, news sentiment comes from keywords, not FinBERT.
