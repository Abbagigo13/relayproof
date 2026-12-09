-- DropIndex
DROP INDEX "VerificationJob_status_idx";

-- AlterTable
ALTER TABLE "Submission" ADD COLUMN     "taskVersion" INTEGER;

-- AlterTable
ALTER TABLE "TaskVersion" ADD COLUMN     "testSuite" TEXT;

-- AlterTable
ALTER TABLE "VerificationJob" ADD COLUMN     "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "leaseExpiresAt" TIMESTAMP(3),
ADD COLUMN     "runCount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "VerificationResult" ADD COLUMN     "durationMs" INTEGER,
ADD COLUMN     "logLocation" TEXT,
ADD COLUMN     "reportLocation" TEXT,
ADD COLUMN     "testsFailed" INTEGER,
ADD COLUMN     "testsPassed" INTEGER,
ADD COLUMN     "testsTotal" INTEGER;

-- CreateIndex
CREATE INDEX "VerificationJob_status_availableAt_idx" ON "VerificationJob"("status", "availableAt");

