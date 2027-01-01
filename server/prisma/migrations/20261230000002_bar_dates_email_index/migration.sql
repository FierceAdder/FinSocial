-- One price bar per stock per IST day, dated at UTC midnight of that day.
-- The unique index on ("stockId", "date") already exists in the baseline.
BEGIN;

-- Rows that fall on the same IST day: keep the one with the higher volume.
DELETE FROM "StockHistory" h
USING (
  SELECT "id", row_number() OVER (
    PARTITION BY "stockId", date_trunc('day', "date" + interval '330 minutes')
    ORDER BY "volume" DESC, "date" DESC, "id"
  ) AS rn
  FROM "StockHistory"
) d
WHERE h."id" = d."id" AND d.rn > 1;

-- No collisions: a row already at the target time is in the same IST day, so it was deduplicated above.
UPDATE "StockHistory"
SET "date" = date_trunc('day', "date" + interval '330 minutes')
WHERE "date" <> date_trunc('day', "date" + interval '330 minutes');

-- Login looks users up by lower(email).
CREATE INDEX IF NOT EXISTS "User_email_lower_idx" ON "User" (lower("email"));

COMMIT;
