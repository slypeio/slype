-- CreateEnum
CREATE TYPE "TagColor" AS ENUM ('gray', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'violet', 'pink');

-- AlterTable
ALTER TABLE "Tag" ADD COLUMN     "color" "TagColor" NOT NULL DEFAULT 'gray';
