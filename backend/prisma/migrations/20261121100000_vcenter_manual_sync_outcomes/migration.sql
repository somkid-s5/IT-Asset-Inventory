CREATE TYPE "VmSyncOutcome" AS ENUM (
  'NEW',
  'CHANGED',
  'UNCHANGED',
  'MISSING',
  'RETURNED'
);

ALTER TABLE "VmDiscovery"
  ADD COLUMN "syncOutcome" "VmSyncOutcome";

ALTER TABLE "VmInventory"
  ADD COLUMN "lifecycleStateBeforeMissing" "VmLifecycleState",
  ADD COLUMN "syncOutcome" "VmSyncOutcome";
