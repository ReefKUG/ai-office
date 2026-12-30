-- AlterEnum
ALTER TYPE "TaskStatus" ADD VALUE 'RESEARCHING';
ALTER TYPE "TaskStatus" ADD VALUE 'CHOOSING_IDEA';
ALTER TYPE "TaskStatus" ADD VALUE 'SPECIFYING';
ALTER TYPE "TaskStatus" ADD VALUE 'APPROVING_SPEC';
ALTER TYPE "TaskStatus" ADD VALUE 'DESIGNING';

-- CreateEnum
CREATE TYPE "ProductKind" AS ENUM ('app', 'module');

-- CreateTable
CREATE TABLE "Research" (
    "id" TEXT NOT NULL,
    "goal" TEXT NOT NULL,
    "ideas" JSONB NOT NULL,
    "sources" JSONB NOT NULL,
    "searchHtml" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Research_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Design" (
    "id" TEXT NOT NULL,
    "specId" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "files" JSONB NOT NULL,
    "decisions" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Design_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "Spec" ADD COLUMN "kind" "ProductKind" NOT NULL DEFAULT 'module';

-- Code becomes a list of files. Existing code was always one file, code.ts.
ALTER TABLE "Code" ADD COLUMN "files" JSONB;
UPDATE "Code" SET "files" = jsonb_build_array(jsonb_build_object('path', 'code.ts', 'content', "code"));
ALTER TABLE "Code" ALTER COLUMN "files" SET NOT NULL;
ALTER TABLE "Code" DROP COLUMN "code";

-- A task can now start from a goal, before it has a spec.
ALTER TABLE "Task" ADD COLUMN "goal" TEXT,
ADD COLUMN "researchId" TEXT,
ADD COLUMN "ideaIndex" INTEGER,
ADD COLUMN "specNote" TEXT,
ADD COLUMN "designId" TEXT,
ALTER COLUMN "specId" DROP NOT NULL;

-- Every call belongs to a task, also the ones that produced no artifact.
ALTER TABLE "LlmCall" ADD COLUMN "taskId" TEXT;
UPDATE "LlmCall" c SET "taskId" = t."id" FROM "Code" a, "Task" t WHERE c."codeId" = a."id" AND t."specId" = a."specId";
UPDATE "LlmCall" c SET "taskId" = t."id" FROM "Review" a, "Task" t WHERE c."reviewId" = a."id" AND t."specId" = a."specId";

-- AddForeignKey
ALTER TABLE "Design" ADD CONSTRAINT "Design_specId_fkey" FOREIGN KEY ("specId") REFERENCES "Spec"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LlmCall" ADD CONSTRAINT "LlmCall_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Task" DROP CONSTRAINT "Task_specId_fkey";
ALTER TABLE "Task" ADD CONSTRAINT "Task_specId_fkey" FOREIGN KEY ("specId") REFERENCES "Spec"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Task" ADD CONSTRAINT "Task_researchId_fkey" FOREIGN KEY ("researchId") REFERENCES "Research"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Task" ADD CONSTRAINT "Task_designId_fkey" FOREIGN KEY ("designId") REFERENCES "Design"("id") ON DELETE SET NULL ON UPDATE CASCADE;
