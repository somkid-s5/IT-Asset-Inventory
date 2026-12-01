-- Reconcile ApplicationAccess indexes from older deployments with the current
-- Prisma schema. Keep implicit relation tables' composite primary keys; Prisma
-- owns those keys. The partial one-primary indexes remain database-only rules.
DROP INDEX IF EXISTS "ApplicationAccess_applicationId_idx";
DROP INDEX IF EXISTS "ApplicationAccess_environmentId_idx";
DROP INDEX IF EXISTS "ApplicationAccess_environmentId_sortOrder_idx";

CREATE INDEX IF NOT EXISTS "ApplicationAccess_applicationId_environmentId_sortOrder_idx"
  ON "ApplicationAccess"("applicationId", "environmentId", "sortOrder");
CREATE INDEX IF NOT EXISTS "ApplicationAccess_environmentId_isPrimary_idx"
  ON "ApplicationAccess"("environmentId", "isPrimary");

