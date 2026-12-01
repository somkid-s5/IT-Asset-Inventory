ALTER TABLE "AssetAttachment"
  ADD COLUMN "idempotencyKey" TEXT,
  ADD COLUMN "contentSha256" TEXT;

UPDATE "AssetAttachment"
SET "idempotencyKey" = gen_random_uuid()::text
WHERE "idempotencyKey" IS NULL;

ALTER TABLE "AssetAttachment"
  ALTER COLUMN "idempotencyKey" SET NOT NULL;

CREATE UNIQUE INDEX "AssetAttachment_idempotencyKey_key"
  ON "AssetAttachment"("idempotencyKey");
