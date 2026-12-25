-- AlterEnum
ALTER TYPE "TaskStatus" ADD VALUE 'DELIVERING';

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "prUrl" TEXT;
