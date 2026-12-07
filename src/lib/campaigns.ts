/**
 * Campaigns: one admin-selected batch of template messages of one kind
 * (Save the Date, official invitation, final confirmation, reminder).
 *
 * Safety:
 *  - nothing is sent to guests without consent or who opted out;
 *  - a guest gets at most one active message of each kind unless the admin explicitly resends
 *    (concurrent sends race on a per-guest idempotency key – exactly one wins);
 *  - the website flow needs a personal link – guests whose link was revoked are skipped;
 *  - the worker applies every messaging policy again right before sending.
 */
import { Prisma, type CampaignKind, type MessageSource } from "@/generated/prisma/client";
import { prisma } from "./db";
import { audit } from "./audit";
import { HttpError } from "./api";
import { whatsappSendingEnabled } from "./env";
import { getSettings } from "./settings";
import { readState } from "./conversation/context";
import { initialState } from "./conversation/types";
import { queueOutbound } from "./whatsapp/outbound";
import { buildPayload, templateNameFor } from "./invitations";
import { weddingIsOver } from "./rsvp/time";

export const CAMPAIGN_KINDS: CampaignKind[] = ["SAVE_THE_DATE", "INVITATION", "FINAL_CONFIRMATION", "REMINDER"];

export const KIND_LABEL: Record<CampaignKind, string> = {
  SAVE_THE_DATE: "שמרו את התאריך",
  INVITATION: "הזמנה רשמית",
  FINAL_CONFIRMATION: "אישור הגעה סופי",
  REMINDER: "תזכורת",
};

const ACTIVE = ["QUEUED", "SENDING", "SENT", "DELIVERED", "READ"] as const;
const REMINDER_GAP_MS = 20 * 3_600_000;

export function sourceFor(kind: CampaignKind): MessageSource {
  return kind === "INVITATION" ? "INVITATION" : kind === "REMINDER" ? "REMINDER" : "CAMPAIGN";
}

/** Messages of this kind already sent to a guest (any status) – drives "already sent" and the idempotency key. */
function kindWhere(kind: CampaignKind, guestId: string): Prisma.MessageWhereInput {
  if (kind === "INVITATION") return { guestId, source: "INVITATION" };
  if (kind === "REMINDER") return { guestId, source: "REMINDER" };
  return { guestId, source: "CAMPAIGN", campaign: { kind } };
}

const KEY_PREFIX: Record<CampaignKind, string> = {
  INVITATION: "invite",
  SAVE_THE_DATE: "std",
  FINAL_CONFIRMATION: "final",
  REMINDER: "reminder-manual",
};

export type CampaignReport = {
  campaignId: string | null;
  queued: number;
  alreadySent: number;
  noConsent: number;
  optedOut: number;
  noLink: number;
  notFound: number;
};

export async function sendCampaign(
  kind: CampaignKind,
  guestIds: string[],
  opts: { resend?: boolean; name?: string } = {},
): Promise<CampaignReport> {
  if (!whatsappSendingEnabled()) {
    throw new HttpError(409, "שליחת הודעות וואטסאפ כבויה בשרת (WHATSAPP_SENDING=disabled). אתר אישורי ההגעה ממשיך לעבוד.");
  }
  const settings = await getSettings();
  if (weddingIsOver(settings.weddingDate)) throw new HttpError(409, "תאריך החתונה עבר – לא שולחים הודעות");
  const website = settings.guestFlow !== "chatbot";
  const uniqueIds = [...new Set(guestIds)];

  const now = new Date();
  const campaign = await prisma.campaign.create({
    data: {
      kind,
      name: (opts.name?.trim() || `${KIND_LABEL[kind]} · ${now.toLocaleString("he-IL", { timeZone: process.env.APP_TIMEZONE || "Asia/Jerusalem", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}`).slice(0, 120),
      templateName: templateNameFor(kind, settings),
      templateLanguage: settings.templateLanguage,
    },
  });
  const report: CampaignReport = { campaignId: campaign.id, queued: 0, alreadySent: 0, noConsent: 0, optedOut: 0, noLink: 0, notFound: 0 };
  const guests = await prisma.guest.findMany({ where: { id: { in: uniqueIds } } });
  report.notFound = uniqueIds.length - guests.length;
  const skipped: { guestId: string; outcome: string }[] = [];

  for (const g of guests) {
    if (g.consentStatus === "OPTED_OUT") {
      report.optedOut++;
      skipped.push({ guestId: g.id, outcome: "skipped:opted_out" });
      continue;
    }
    if (g.consentStatus !== "GRANTED") {
      report.noConsent++;
      skipped.push({ guestId: g.id, outcome: "skipped:no_consent" });
      continue;
    }
    if (website && !g.rsvpToken) {
      report.noLink++;
      skipped.push({ guestId: g.id, outcome: "skipped:no_link" });
      continue;
    }
    const previous = await prisma.message.findMany({ where: kindWhere(kind, g.id), select: { status: true, createdAt: true } });
    const active = previous.some((m) => (ACTIVE as readonly string[]).includes(m.status));
    const tooSoon = kind === "REMINDER" && !!g.lastReminderAt && now.getTime() - g.lastReminderAt.getTime() < REMINDER_GAP_MS;
    if (!opts.resend && (kind === "REMINDER" ? tooSoon : active)) {
      report.alreadySent++;
      skipped.push({ guestId: g.id, outcome: "skipped:already_sent" });
      continue;
    }

    let created = false;
    try {
      created = await prisma.$transaction(async (tx) => {
        const res = await queueOutbound(tx, {
          guestId: g.id,
          source: sourceFor(kind),
          payload: buildPayload(kind, g, settings),
          idempotencyKey: `${KEY_PREFIX[kind]}:${g.id}:${previous.length + 1}`,
          campaignId: campaign.id,
        });
        if (!res.created) return false;
        await tx.campaignRecipient.create({ data: { campaignId: campaign.id, guestId: g.id, messageId: res.messageId, outcome: "queued" } });
        if (kind === "INVITATION") {
          const state = readState(g);
          await tx.guest.update({
            where: { id: g.id },
            data: {
              inviteStatus: "QUEUED",
              invitedAt: now,
              reminderCount: 0,
              lastReminderAt: null,
              conversationState: state.stage === "not_invited" ? initialState("awaiting_rsvp") : state,
            },
          });
        } else if (kind === "REMINDER") {
          await tx.guest.update({ where: { id: g.id }, data: { reminderCount: { increment: 1 }, lastReminderAt: now } });
        }
        return true;
      });
    } catch (err) {
      // Two concurrent sends for the same guest (double click, two admins): exactly one wins.
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
    }
    if (created) report.queued++;
    else {
      report.alreadySent++;
      skipped.push({ guestId: g.id, outcome: "skipped:already_sent" });
    }
  }

  if (report.queued === 0) {
    // Nothing went out: don't keep an empty campaign in the history.
    await prisma.campaign.delete({ where: { id: campaign.id } });
    report.campaignId = null;
  } else if (skipped.length) {
    await prisma.campaignRecipient.createMany({ data: skipped.map((s) => ({ ...s, campaignId: campaign.id })), skipDuplicates: true });
  }
  await audit("campaign.sent", {
    actor: "admin",
    entityType: "Campaign",
    entityId: report.campaignId ?? undefined,
    details: { kind, ...report, resend: !!opts.resend },
  });
  return report;
}

// ── Backwards-compatible invitation API ──

export type InviteReport = {
  queued: number;
  alreadyInvited: number;
  noConsent: number;
  optedOut: number;
  notFound: number;
  noLink: number;
  campaignId: string | null;
};

export async function sendInvitations(guestIds: string[], opts: { resend?: boolean } = {}): Promise<InviteReport> {
  const r = await sendCampaign("INVITATION", guestIds, opts);
  return { queued: r.queued, alreadyInvited: r.alreadySent, noConsent: r.noConsent, optedOut: r.optedOut, notFound: r.notFound, noLink: r.noLink, campaignId: r.campaignId };
}

// ── Reporting ──

export async function listCampaigns() {
  const campaigns = await prisma.campaign.findMany({ orderBy: { createdAt: "desc" }, take: 200 });
  if (campaigns.length === 0) return [];
  const ids = campaigns.map((c) => c.id);
  const [statusRows, recipients] = await Promise.all([
    prisma.message.groupBy({ by: ["campaignId", "status"], where: { campaignId: { in: ids } }, _count: { _all: true } }),
    prisma.campaignRecipient.findMany({
      where: { campaignId: { in: ids } },
      select: { campaignId: true, outcome: true, guest: { select: { id: true, linkLastOpenedAt: true, rsvpLastSubmittedAt: true, stdRespondedAt: true } } },
    }),
  ]);
  return campaigns.map((c) => {
    const statuses: Record<string, number> = {};
    for (const r of statusRows) if (r.campaignId === c.id) statuses[r.status] = r._count._all;
    const mine = recipients.filter((r) => r.campaignId === c.id);
    const queued = mine.filter((r) => r.outcome === "queued");
    const respondedAt = (g: (typeof mine)[number]["guest"]) => (c.kind === "SAVE_THE_DATE" ? g.stdRespondedAt : g.rsvpLastSubmittedAt);
    return {
      id: c.id,
      kind: c.kind,
      name: c.name,
      templateName: c.templateName,
      createdAt: c.createdAt,
      recipients: queued.length,
      skipped: mine.length - queued.length,
      statuses,
      opened: queued.filter((r) => r.guest.linkLastOpenedAt && r.guest.linkLastOpenedAt >= c.createdAt).length,
      responded: queued.filter((r) => {
        const at = respondedAt(r.guest);
        return at && at >= c.createdAt;
      }).length,
    };
  });
}

/** Per guest: how many messages of each kind were queued (drives the campaign audience picker). */
export async function receivedKinds(): Promise<Record<string, Partial<Record<CampaignKind, number>>>> {
  const rows = await prisma.message.findMany({
    where: { direction: "OUTBOUND", source: { in: ["INVITATION", "REMINDER", "CAMPAIGN"] }, status: { in: [...ACTIVE] }, guestId: { not: null } },
    select: { guestId: true, source: true, campaign: { select: { kind: true } } },
  });
  const out: Record<string, Partial<Record<CampaignKind, number>>> = {};
  for (const r of rows) {
    const kind: CampaignKind | undefined = r.source === "INVITATION" ? "INVITATION" : r.source === "REMINDER" ? "REMINDER" : r.campaign?.kind;
    if (!kind || !r.guestId) continue;
    const m = (out[r.guestId] ??= {});
    m[kind] = (m[kind] ?? 0) + 1;
  }
  return out;
}
