-- AlterEnum
ALTER TYPE "MessageStatus" ADD VALUE 'SENDING';

-- AlterTable
ALTER TABLE "WeddingSettings" ADD COLUMN     "dailyReplyLimit" INTEGER NOT NULL DEFAULT 400,
ADD COLUMN     "testModeEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "testRecipients" TEXT[] DEFAULT ARRAY[]::TEXT[],
ALTER COLUMN "dailyMessageLimit" SET DEFAULT 250;

-- CreateTable
CREATE TABLE "SystemState" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SystemState_pkey" PRIMARY KEY ("key")
);

-- Data integrity: attendance numbers can never be negative or inconsistent.
ALTER TABLE "Guest" ADD CONSTRAINT "Guest_adults_nonneg" CHECK ("adults" IS NULL OR "adults" >= 0);
ALTER TABLE "Guest" ADD CONSTRAINT "Guest_children_nonneg" CHECK ("children" IS NULL OR "children" >= 0);
ALTER TABLE "Guest" ADD CONSTRAINT "Guest_max_guests_nonneg" CHECK ("maxGuests" IS NULL OR "maxGuests" >= 0);
ALTER TABLE "Guest" ADD CONSTRAINT "Guest_total_consistent" CHECK (
  "totalAttendees" IS NULL OR "adults" IS NULL OR "children" IS NULL OR "totalAttendees" = "adults" + "children"
);
