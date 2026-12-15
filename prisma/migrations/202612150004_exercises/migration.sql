BEGIN;

-- A private original is never reattached to a shared resource. The board
-- stores a separate lesson asset and has no dependency on the exercise.
ALTER TABLE "Asset" ADD COLUMN "exerciseOriginal" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "Exercise" (
    "id" UUID PRIMARY KEY,
    "ownerId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "topic" TEXT NOT NULL CHECK (char_length(btrim("topic")) BETWEEN 1 AND 80),
    "title" TEXT NOT NULL CHECK (char_length(btrim("title")) BETWEEN 1 AND 120),
    "text" TEXT NOT NULL DEFAULT '' CHECK (char_length("text") <= 1400),
    "assetId" UUID REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "pdfPage" INTEGER CHECK ("pdfPage" IS NULL OR ("assetId" IS NOT NULL AND "pdfPage" BETWEEN 1 AND 10000000)),
    "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CHECK (btrim("text") <> '' OR "assetId" IS NOT NULL)
);

CREATE UNIQUE INDEX "Exercise_assetId_key" ON "Exercise"("assetId");
CREATE INDEX "Exercise_ownerId_updatedAt_idx" ON "Exercise"("ownerId", "updatedAt");

COMMIT;
