-- AlterTable
ALTER TABLE "Guest" ADD COLUMN     "allergyDetails" TEXT,
ADD COLUMN     "dietChoices" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "needsTransport" BOOLEAN,
ADD COLUMN     "transportPickup" TEXT,
ADD COLUMN     "veganMeals" INTEGER,
ADD COLUMN     "vegetarianMeals" INTEGER;

-- AlterTable
ALTER TABLE "RsvpResponse" ADD COLUMN     "allergyDetails" TEXT,
ADD COLUMN     "dietChoices" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "needsTransport" BOOLEAN,
ADD COLUMN     "transportPickup" TEXT,
ADD COLUMN     "veganMeals" INTEGER,
ADD COLUMN     "vegetarianMeals" INTEGER;

-- AlterTable
ALTER TABLE "WeddingSettings" ADD COLUMN     "askTransport" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "dietaryRequired" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "transportRequired" BOOLEAN NOT NULL DEFAULT true;

-- Real wedding details (מיקה ואורי · 29.07.2027 · גן הפקאן).
-- Only replaces empty or fictional sample settings (never details the couple already entered).
-- The wedding time and venue address stay configurable: sample values are cleared, never invented.
UPDATE "WeddingSettings"
SET "weddingTime"  = CASE WHEN "venueName" = 'אולמי הדוגמה' THEN '' ELSE "weddingTime" END,
    "venueAddress" = CASE WHEN "venueName" = 'אולמי הדוגמה' THEN '' ELSE "venueAddress" END,
    "mapsLink"     = CASE WHEN "mapsLink" = 'https://waze.com/ul?q=example' THEN '' ELSE "mapsLink" END,
    "rsvpDeadline" = CASE WHEN "venueName" = 'אולמי הדוגמה' THEN '' ELSE "rsvpDeadline" END,
    "brideName"    = 'מיקה',
    "groomName"    = 'אורי',
    "weddingDate"  = '2027-07-29',
    "venueName"    = 'גן הפקאן',
    "updatedAt"    = now()
WHERE "brideName" IN ('', 'נועה') AND "groomName" IN ('', 'איתי');
