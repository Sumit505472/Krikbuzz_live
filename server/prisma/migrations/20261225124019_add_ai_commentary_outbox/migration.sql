-- CreateEnum
CREATE TYPE "CommentarySource" AS ENUM ('DETERMINISTIC', 'AI');

-- CreateEnum
CREATE TYPE "CommentaryOutboxStatus" AS ENUM ('PENDING', 'QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED');

-- AlterEnum
ALTER TYPE "CommentaryStatus" ADD VALUE 'GENERATING';

-- AlterTable
ALTER TABLE "Ball" ADD COLUMN     "commentaryModel" TEXT,
ADD COLUMN     "commentarySource" "CommentarySource" NOT NULL DEFAULT 'DETERMINISTIC',
ADD COLUMN     "commentaryUpdatedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "CommentaryOutbox" (
    "id" TEXT NOT NULL,
    "ballId" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "status" "CommentaryOutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CommentaryOutbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CommentaryOutbox_ballId_key" ON "CommentaryOutbox"("ballId");

-- CreateIndex
CREATE INDEX "CommentaryOutbox_status_availableAt_idx" ON "CommentaryOutbox"("status", "availableAt");

-- CreateIndex
CREATE UNIQUE INDEX "CommentaryOutbox_matchId_seq_key" ON "CommentaryOutbox"("matchId", "seq");

-- AddForeignKey
ALTER TABLE "CommentaryOutbox" ADD CONSTRAINT "CommentaryOutbox_ballId_fkey" FOREIGN KEY ("ballId") REFERENCES "Ball"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommentaryOutbox" ADD CONSTRAINT "CommentaryOutbox_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;
