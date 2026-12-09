-- CreateTable
CREATE TABLE "VerificationArtifact" (
    "id" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "reportJson" TEXT,
    "logText" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerificationArtifact_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VerificationArtifact_jobId_key" ON "VerificationArtifact"("jobId");

-- AddForeignKey
ALTER TABLE "VerificationArtifact" ADD CONSTRAINT "VerificationArtifact_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "VerificationJob"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

