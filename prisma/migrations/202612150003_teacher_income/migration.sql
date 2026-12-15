BEGIN;

CREATE TABLE "StudentRate" (
    "pairId" UUID PRIMARY KEY REFERENCES "Pair"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "minutes" INTEGER NOT NULL DEFAULT 60 CHECK ("minutes" BETWEEN 10 AND 300),
    "hourlyKopecks" INTEGER CHECK ("hourlyKopecks" BETWEEN 0 AND 999999999),
    "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0)
);

CREATE TABLE "LessonIncome" (
    "lessonId" UUID NOT NULL REFERENCES "Lesson"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "pairId" UUID NOT NULL REFERENCES "Pair"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "held" BOOLEAN NOT NULL DEFAULT true,
    "minutes" INTEGER NOT NULL CHECK ("minutes" BETWEEN 1 AND 1440),
    "hourlyKopecks" INTEGER CHECK ("hourlyKopecks" BETWEEN 0 AND 999999999),
    "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0),
    PRIMARY KEY ("lessonId", "pairId")
);

CREATE INDEX "LessonIncome_pairId_idx" ON "LessonIncome" ("pairId");

-- Historical completions have no known price. Expiry of a one-off link also
-- closes the room, so leave those outcomes for the teacher to confirm.
INSERT INTO "LessonIncome" ("lessonId", "pairId", "minutes")
SELECT l."id", p."id", l."duration"
FROM "Lesson" l
CROSS JOIN LATERAL (
    SELECT l."pairId"
    UNION
    SELECT g."pairId" FROM "LessonGuest" g WHERE g."lessonId" = l."id"
) roster
JOIN "Pair" p ON p."id" = roster."pairId"
LEFT JOIN "QuickLesson" q ON q."lessonId" = l."id"
LEFT JOIN "QuickSeat" s ON s."lessonId" = l."id" AND s."userId" = p."studentId"
WHERE l."status" = 'DONE'
  AND (q."lessonId" IS NULL OR (
      s."joinedAt" IS NOT NULL AND (q."expiresAt" IS NULL OR l."finishedAt" < q."expiresAt")
  ));

COMMIT;
