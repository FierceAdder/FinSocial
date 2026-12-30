-- AlterTable
ALTER TABLE "User" ADD COLUMN     "pendingRoundId" TEXT;

-- CreateTable
CREATE TABLE "ReplayRound" (
    "id" TEXT NOT NULL,
    "stockId" TEXT NOT NULL,
    "cutDate" TIMESTAMP(3) NOT NULL,
    "bars" JSONB NOT NULL,
    "outcomeBars" JSONB NOT NULL,
    "returnPct" DOUBLE PRECISION NOT NULL,
    "outcome" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReplayRound_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoundCall" (
    "id" TEXT NOT NULL,
    "roundId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "reason" TEXT,
    "correct" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RoundCall_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OosPrediction" (
    "id" TEXT NOT NULL,
    "stockId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "sellProb" DOUBLE PRECISION NOT NULL,
    "holdProb" DOUBLE PRECISION NOT NULL,
    "buyProb" DOUBLE PRECISION NOT NULL,
    "modelVersion" TEXT NOT NULL,

    CONSTRAINT "OosPrediction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReplayRound_stockId_cutDate_key" ON "ReplayRound"("stockId", "cutDate");

-- CreateIndex
CREATE INDEX "RoundCall_userId_idx" ON "RoundCall"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "RoundCall_roundId_userId_key" ON "RoundCall"("roundId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "OosPrediction_stockId_date_modelVersion_key" ON "OosPrediction"("stockId", "date", "modelVersion");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_pendingRoundId_fkey" FOREIGN KEY ("pendingRoundId") REFERENCES "ReplayRound"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReplayRound" ADD CONSTRAINT "ReplayRound_stockId_fkey" FOREIGN KEY ("stockId") REFERENCES "Stock"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoundCall" ADD CONSTRAINT "RoundCall_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "ReplayRound"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoundCall" ADD CONSTRAINT "RoundCall_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OosPrediction" ADD CONSTRAINT "OosPrediction_stockId_fkey" FOREIGN KEY ("stockId") REFERENCES "Stock"("id") ON DELETE CASCADE ON UPDATE CASCADE;

