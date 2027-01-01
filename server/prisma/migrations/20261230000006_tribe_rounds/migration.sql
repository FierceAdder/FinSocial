-- Rounds started in Tribe rooms. Additive only.
ALTER TABLE "ChatMessage" ADD COLUMN "roundId" TEXT;
ALTER TABLE "RoundCall" ADD COLUMN "channelId" TEXT;
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "ReplayRound"("id") ON DELETE SET NULL ON UPDATE CASCADE;
