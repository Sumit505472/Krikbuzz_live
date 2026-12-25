-- CreateEnum
CREATE TYPE "SummaryType" AS ENUM ('INNINGS_1', 'INNINGS_2', 'MATCH');

-- CreateEnum
CREATE TYPE "SummaryStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "SummarySource" AS ENUM ('DETERMINISTIC', 'AI');

-- CreateTable
CREATE TABLE "MatchSummary" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "inningsId" TEXT,
    "type" "SummaryType" NOT NULL,
    "status" "SummaryStatus" NOT NULL DEFAULT 'PENDING',
    "source" "SummarySource" NOT NULL DEFAULT 'DETERMINISTIC',
    "headline" TEXT,
    "overview" TEXT,
    "keyHighlights" JSONB NOT NULL DEFAULT '[]',
    "turningPoints" JSONB NOT NULL DEFAULT '[]',
    "conclusion" TEXT,
    "statistics" JSONB NOT NULL DEFAULT '{}',
    "model" TEXT,
    "asOfSequence" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MatchSummary_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SummaryOutbox" (
    "id" TEXT NOT NULL,
    "summaryId" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "inningsId" TEXT,
    "type" "SummaryType" NOT NULL,
    "status" "CommentaryOutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SummaryOutbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MatchSummary_matchId_status_idx" ON "MatchSummary"("matchId", "status");

-- CreateIndex
CREATE INDEX "MatchSummary_matchId_createdAt_idx" ON "MatchSummary"("matchId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MatchSummary_matchId_type_inningsId_key" ON "MatchSummary"("matchId", "type", "inningsId");

-- CreateIndex
CREATE UNIQUE INDEX "SummaryOutbox_summaryId_key" ON "SummaryOutbox"("summaryId");

-- CreateIndex
CREATE INDEX "SummaryOutbox_status_availableAt_idx" ON "SummaryOutbox"("status", "availableAt");

-- CreateIndex
CREATE UNIQUE INDEX "SummaryOutbox_matchId_type_inningsId_key" ON "SummaryOutbox"("matchId", "type", "inningsId");

-- AddForeignKey
ALTER TABLE "MatchSummary" ADD CONSTRAINT "MatchSummary_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchSummary" ADD CONSTRAINT "MatchSummary_inningsId_fkey" FOREIGN KEY ("inningsId") REFERENCES "Innings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SummaryOutbox" ADD CONSTRAINT "SummaryOutbox_summaryId_fkey" FOREIGN KEY ("summaryId") REFERENCES "MatchSummary"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SummaryOutbox" ADD CONSTRAINT "SummaryOutbox_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SummaryOutbox" ADD CONSTRAINT "SummaryOutbox_inningsId_fkey" FOREIGN KEY ("inningsId") REFERENCES "Innings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
