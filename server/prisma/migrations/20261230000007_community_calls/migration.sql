-- Additive: community BUY and SELL calls and their backing.
-- CreateTable
CREATE TABLE "CommunityCall" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "stockId" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "barDate" TIMESTAMP(3) NOT NULL,
    "entryPrice" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "returnPct" DOUBLE PRECISION,
    "correct" BOOLEAN,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommunityCall_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallBacking" (
    "id" TEXT NOT NULL,
    "callId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CallBacking_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CommunityCall_userId_idx" ON "CommunityCall"("userId");

-- CreateIndex
CREATE INDEX "CommunityCall_status_stockId_idx" ON "CommunityCall"("status", "stockId");

-- CreateIndex
CREATE UNIQUE INDEX "CallBacking_callId_userId_key" ON "CallBacking"("callId", "userId");

-- AddForeignKey
ALTER TABLE "CommunityCall" ADD CONSTRAINT "CommunityCall_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommunityCall" ADD CONSTRAINT "CommunityCall_stockId_fkey" FOREIGN KEY ("stockId") REFERENCES "Stock"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallBacking" ADD CONSTRAINT "CallBacking_callId_fkey" FOREIGN KEY ("callId") REFERENCES "CommunityCall"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallBacking" ADD CONSTRAINT "CallBacking_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- One open call per user and stock, also under concurrent requests.
CREATE UNIQUE INDEX "CommunityCall_one_open" ON "CommunityCall"("userId", "stockId") WHERE "status" = 'open';
