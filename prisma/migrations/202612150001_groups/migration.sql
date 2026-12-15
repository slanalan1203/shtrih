BEGIN;

-- AlterTable
ALTER TABLE "Lesson" ADD COLUMN     "groupName" TEXT;

-- CreateTable
CREATE TABLE "StudyGroup" (
    "id" UUID NOT NULL,
    "teacherId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "StudyGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GroupMember" (
    "groupId" UUID NOT NULL,
    "pairId" UUID NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "GroupMember_pkey" PRIMARY KEY ("groupId","pairId")
);

-- CreateTable
CREATE TABLE "LessonGuest" (
    "lessonId" UUID NOT NULL,
    "pairId" UUID NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "LessonGuest_pkey" PRIMARY KEY ("lessonId","pairId")
);

-- CreateTable
CREATE TABLE "_GroupAttachments" (
    "A" UUID NOT NULL,
    "B" UUID NOT NULL,

    CONSTRAINT "_GroupAttachments_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE UNIQUE INDEX "StudyGroup_teacherId_nameKey_key" ON "StudyGroup"("teacherId", "nameKey");

-- CreateIndex
CREATE INDEX "GroupMember_pairId_idx" ON "GroupMember"("pairId");

-- CreateIndex
CREATE INDEX "LessonGuest_pairId_idx" ON "LessonGuest"("pairId");

-- CreateIndex
CREATE INDEX "_GroupAttachments_B_index" ON "_GroupAttachments"("B");

-- AddForeignKey
ALTER TABLE "StudyGroup" ADD CONSTRAINT "StudyGroup_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupMember" ADD CONSTRAINT "GroupMember_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "StudyGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupMember" ADD CONSTRAINT "GroupMember_pairId_fkey" FOREIGN KEY ("pairId") REFERENCES "Pair"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LessonGuest" ADD CONSTRAINT "LessonGuest_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "Lesson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LessonGuest" ADD CONSTRAINT "LessonGuest_pairId_fkey" FOREIGN KEY ("pairId") REFERENCES "Pair"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_GroupAttachments" ADD CONSTRAINT "_GroupAttachments_A_fkey" FOREIGN KEY ("A") REFERENCES "Asset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_GroupAttachments" ADD CONSTRAINT "_GroupAttachments_B_fkey" FOREIGN KEY ("B") REFERENCES "Entry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
