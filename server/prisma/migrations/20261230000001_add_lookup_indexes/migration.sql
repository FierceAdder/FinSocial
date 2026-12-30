-- CreateIndex
CREATE INDEX "Trade_stockId_idx" ON "Trade"("stockId");

-- CreateIndex
CREATE INDEX "ForumAnswer_questionId_idx" ON "ForumAnswer"("questionId");

-- CreateIndex
CREATE INDEX "Follow_followingId_idx" ON "Follow"("followingId");

-- CreateIndex
CREATE INDEX "WatchlistItem_stockId_idx" ON "WatchlistItem"("stockId");

