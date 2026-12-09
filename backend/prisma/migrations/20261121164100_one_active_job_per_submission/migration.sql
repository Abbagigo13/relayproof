-- A submission may have at most one queued or running verification job.
-- Prisma cannot express partial indexes, so this is raw SQL.
CREATE UNIQUE INDEX "VerificationJob_one_active_per_submission"
ON "VerificationJob" ("submissionId")
WHERE "status" IN ('QUEUED', 'RUNNING');
