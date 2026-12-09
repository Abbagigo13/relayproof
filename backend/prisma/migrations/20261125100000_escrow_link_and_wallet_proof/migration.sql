-- AlterTable
ALTER TABLE "Agent" ADD COLUMN     "walletVerifiedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "escrowChainId" INTEGER,
ADD COLUMN     "escrowContract" TEXT,
ADD COLUMN     "escrowFunder" TEXT;

