-- RSVP website flow: personal links, response history, campaigns, website settings.
-- ADD COLUMN with a volatile default evaluates gen_random_uuid() per existing row, so every
-- existing guest receives its own unguessable link token during this migration.
-- CreateEnum
CREATE TYPE "CampaignKind" AS ENUM ('SAVE_THE_DATE', 'INVITATION', 'FINAL_CONFIRMATION', 'REMINDER');

-- CreateEnum
CREATE TYPE "ResponsePhase" AS ENUM ('SAVE_THE_DATE', 'FINAL');

-- AlterEnum
ALTER TYPE "MessageSource" ADD VALUE 'CAMPAIGN';

-- AlterTable
ALTER TABLE "Guest" ADD COLUMN     "dietary" TEXT,
ADD COLUMN     "guestMessage" TEXT,
ADD COLUMN     "linkFirstOpenedAt" TIMESTAMP(3),
ADD COLUMN     "linkLastOpenedAt" TIMESTAMP(3),
ADD COLUMN     "rsvpFirstSubmittedAt" TIMESTAMP(3),
ADD COLUMN     "rsvpLastSubmittedAt" TIMESTAMP(3),
ADD COLUMN     "rsvpSource" TEXT,
ADD COLUMN     "rsvpSubmissionCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "rsvpToken" TEXT DEFAULT (replace((gen_random_uuid())::text, '-'::text, ''::text) || replace((gen_random_uuid())::text, '-'::text, ''::text)),
ADD COLUMN     "rsvpTokenCreatedAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "stdAdults" INTEGER,
ADD COLUMN     "stdChildren" INTEGER,
ADD COLUMN     "stdRespondedAt" TIMESTAMP(3),
ADD COLUMN     "stdStatus" "RsvpStatus" NOT NULL DEFAULT 'PENDING';

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "campaignId" TEXT;

-- AlterTable
ALTER TABLE "WeddingSettings" ADD COLUMN     "askDietary" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "askNotes" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "coverImageUrl" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "finalTemplateName" TEXT NOT NULL DEFAULT 'wedding_final_confirmation',
ADD COLUMN     "googleMapsLink" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "guestFlow" TEXT NOT NULL DEFAULT 'website',
ADD COLUMN     "publicRsvpEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "remindersEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "rsvpPhase" TEXT NOT NULL DEFAULT 'RSVP',
ADD COLUMN     "saveTheDateTemplateName" TEXT NOT NULL DEFAULT 'wedding_save_the_date',
ADD COLUMN     "showCountdown" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "templateLinkInBody" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "templateUrlButton" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "thankYouAttending" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "thankYouDeclined" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "themeAccent" TEXT NOT NULL DEFAULT '#B8975A',
ADD COLUMN     "themeBackground" TEXT NOT NULL DEFAULT '#FBF8F1',
ADD COLUMN     "themePrimary" TEXT NOT NULL DEFAULT '#6B7353',
ADD COLUMN     "themeSurface" TEXT NOT NULL DEFAULT '#F3EDE1',
ADD COLUMN     "wazeLink" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "websiteFooter" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "websiteGreeting" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "websiteHeadline" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "websiteIntro" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "RsvpResponse" (
    "id" TEXT NOT NULL,
    "guestId" TEXT NOT NULL,
    "phase" "ResponsePhase" NOT NULL,
    "status" "RsvpStatus" NOT NULL,
    "adults" INTEGER,
    "children" INTEGER,
    "dietary" TEXT,
    "message" TEXT,
    "source" TEXT NOT NULL,
    "submissionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RsvpResponse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Campaign" (
    "id" TEXT NOT NULL,
    "kind" "CampaignKind" NOT NULL,
    "name" TEXT NOT NULL,
    "templateName" TEXT NOT NULL,
    "templateLanguage" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Campaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignRecipient" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "guestId" TEXT NOT NULL,
    "messageId" TEXT,
    "outcome" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CampaignRecipient_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RsvpResponse_submissionId_key" ON "RsvpResponse"("submissionId");

-- CreateIndex
CREATE INDEX "RsvpResponse_guestId_createdAt_idx" ON "RsvpResponse"("guestId", "createdAt");

-- CreateIndex
CREATE INDEX "RsvpResponse_phase_createdAt_idx" ON "RsvpResponse"("phase", "createdAt");

-- CreateIndex
CREATE INDEX "Campaign_kind_createdAt_idx" ON "Campaign"("kind", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignRecipient_messageId_key" ON "CampaignRecipient"("messageId");

-- CreateIndex
CREATE INDEX "CampaignRecipient_guestId_idx" ON "CampaignRecipient"("guestId");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignRecipient_campaignId_guestId_key" ON "CampaignRecipient"("campaignId", "guestId");

-- CreateIndex
CREATE UNIQUE INDEX "Guest_rsvpToken_key" ON "Guest"("rsvpToken");

-- CreateIndex
CREATE INDEX "Message_campaignId_idx" ON "Message"("campaignId");

-- AddForeignKey
ALTER TABLE "RsvpResponse" ADD CONSTRAINT "RsvpResponse_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignRecipient" ADD CONSTRAINT "CampaignRecipient_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignRecipient" ADD CONSTRAINT "CampaignRecipient_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;
