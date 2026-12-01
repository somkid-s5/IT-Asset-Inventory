-- Session versioning invalidates every JWT created before this migration,
-- because those tokens do not contain the required sv claim.
ALTER TABLE "User"
ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 1;

-- Retain an Asset's operational status while it is archived so restore does
-- not silently turn maintenance/decommissioned inventory into active stock.
ALTER TABLE "Asset"
ADD COLUMN "statusBeforeArchive" "AssetStatus";

ALTER TABLE "DatabaseInventory"
ADD COLUMN "statusBeforeArchive" "DatabaseStatus";

ALTER TABLE "AssetAttachment"
ADD COLUMN "deletedAt" TIMESTAMP(3);

-- Monotonic source generation lets sync workers discard snapshots that began
-- before a newer sync, source edit, archive, or restore.
ALTER TABLE "VmVCenterSource"
ADD COLUMN "syncGeneration" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "lastSyncError" TEXT;

-- Old blocklist rows contain raw bearer tokens. Existing JWTs are invalidated
-- by the new sessionVersion claim, so replace the table with a digest-only key.
DROP TABLE "TokenBlocklist";

CREATE TABLE "TokenBlocklist" (
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TokenBlocklist_pkey" PRIMARY KEY ("tokenHash")
);

CREATE INDEX "TokenBlocklist_expiresAt_idx"
ON "TokenBlocklist"("expiresAt");
