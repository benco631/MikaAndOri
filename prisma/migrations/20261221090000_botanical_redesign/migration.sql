-- AlterTable
ALTER TABLE "WeddingSettings" ADD COLUMN     "heroPhotoId" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "photos" JSONB NOT NULL DEFAULT '[]',
ALTER COLUMN "themeAccent" SET DEFAULT '#C29A6C',
ALTER COLUMN "themeBackground" SET DEFAULT '#FCF8ED',
ALTER COLUMN "themePrimary" SET DEFAULT '#906340',
ALTER COLUMN "themeSurface" SET DEFAULT '#E6F0D2';

-- Move sites still on the previous default palette (olive/gold) to the botanical palette.
-- A palette the couple chose themselves is left untouched.
UPDATE "WeddingSettings"
SET "themeBackground" = '#FCF8ED', "themeSurface" = '#E6F0D2', "themePrimary" = '#906340', "themeAccent" = '#C29A6C'
WHERE upper("themeBackground") = '#FBF8F1' AND upper("themeSurface") = '#F3EDE1'
  AND upper("themePrimary") = '#6B7353' AND upper("themeAccent") = '#B8975A';
