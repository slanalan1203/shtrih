BEGIN;

-- AlterTable
ALTER TABLE "Notice" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "dedup" TEXT,
ADD COLUMN     "event" TEXT,
ADD COLUMN     "lessonId" UUID,
ADD COLUMN     "sendAt" TIMESTAMPTZ(3),
ADD COLUMN     "slot" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "TelegramAccount" (
    "userId" UUID NOT NULL,
    "chatId" TEXT NOT NULL,
    "linkedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelegramAccount_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "TelegramLink" (
    "userId" UUID NOT NULL,
    "sessionHash" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "chatId" TEXT,
    "firstName" TEXT,
    "confirmation" UUID,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "TelegramLink_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "QuickLesson" (
    "lessonId" UUID NOT NULL,
    "accessKey" TEXT,
    "expiresAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuickLesson_pkey" PRIMARY KEY ("lessonId")
);

-- CreateTable
CREATE TABLE "QuickSeat" (
    "userId" UUID NOT NULL,
    "lessonId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "hash" TEXT,
    "joinedAt" TIMESTAMPTZ(3),

    CONSTRAINT "QuickSeat_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "TelegramAccount_chatId_key" ON "TelegramAccount"("chatId");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramLink_sessionHash_key" ON "TelegramLink"("sessionHash");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramLink_digest_key" ON "TelegramLink"("digest");

-- CreateIndex
CREATE INDEX "TelegramLink_expiresAt_idx" ON "TelegramLink"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "QuickLesson_accessKey_key" ON "QuickLesson"("accessKey");

-- CreateIndex
CREATE INDEX "QuickLesson_expiresAt_idx" ON "QuickLesson"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "QuickSeat_hash_key" ON "QuickSeat"("hash");

-- CreateIndex
CREATE UNIQUE INDEX "QuickSeat_lessonId_position_key" ON "QuickSeat"("lessonId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "Notice_dedup_key" ON "Notice"("dedup");

-- CreateIndex
CREATE INDEX "Notice_sendAt_idx" ON "Notice"("sendAt");

-- CreateIndex
CREATE INDEX "Notice_lessonId_idx" ON "Notice"("lessonId");

-- AddForeignKey
ALTER TABLE "TelegramAccount" ADD CONSTRAINT "TelegramAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramLink" ADD CONSTRAINT "TelegramLink_sessionHash_fkey" FOREIGN KEY ("sessionHash") REFERENCES "Session"("hash") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramLink" ADD CONSTRAINT "TelegramLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuickLesson" ADD CONSTRAINT "QuickLesson_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "Lesson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuickSeat" ADD CONSTRAINT "QuickSeat_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuickSeat" ADD CONSTRAINT "QuickSeat_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "QuickLesson"("lessonId") ON DELETE CASCADE ON UPDATE CASCADE;


COMMIT;
