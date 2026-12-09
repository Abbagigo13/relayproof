-- CreateEnum
CREATE TYPE "KeyStatus" AS ENUM ('ACTIVE', 'RETIRED');

-- DropIndex
DROP INDEX "ProofPack_verificationResultId_idx";

-- AlterTable
ALTER TABLE "ProofPack" ADD COLUMN     "document" JSONB NOT NULL,
ADD COLUMN     "passed" BOOLEAN NOT NULL,
ADD COLUMN     "signer" TEXT NOT NULL;

-- CreateTable
CREATE TABLE "EvaluatorKey" (
    "id" UUID NOT NULL,
    "address" TEXT NOT NULL,
    "status" "KeyStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retiredAt" TIMESTAMP(3),

    CONSTRAINT "EvaluatorKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EvaluatorKey_address_key" ON "EvaluatorKey"("address");

-- CreateIndex
CREATE UNIQUE INDEX "ProofPack_verificationResultId_key" ON "ProofPack"("verificationResultId");

-- CreateIndex
CREATE INDEX "ProofPack_signer_idx" ON "ProofPack"("signer");

