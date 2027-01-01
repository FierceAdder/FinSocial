-- Leaderboard snapshots now hold Blind Replay scores. The return-based columns keep their data
-- but are no longer written, so they become optional.
ALTER TABLE "LeaderboardSnapshot"
  ADD COLUMN "calls" INTEGER,
  ADD COLUMN "correct" INTEGER,
  ADD COLUMN "hitRate" DOUBLE PRECISION,
  ADD COLUMN "baseline" DOUBLE PRECISION,
  ADD COLUMN "low" DOUBLE PRECISION,
  ALTER COLUMN "returnsPct" DROP NOT NULL,
  ALTER COLUMN "tradeCount" DROP NOT NULL,
  ALTER COLUMN "winRate" DROP NOT NULL,
  ALTER COLUMN "portfolioValue" DROP NOT NULL;
