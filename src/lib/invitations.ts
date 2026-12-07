import { Prisma, type Guest } from "@/generated/prisma/client";
import { prisma } from "./db";
import { audit } from "./audit";
import { env } from "./env";
import { getSettings, type Settings } from "./settings";
import { M } from "./conversation/messages";
import { firstName, readState, weddingContext } from "./conversation/context";
import { BUTTONS, initialState } from "./conversation/types";
import { queueOutbound } from "./whatsapp/outbound";
import type { OutboundPayload } from "./whatsapp/types";

const TEMPLATE_BUTTONS = [
  BUTTONS.RSVP_YES,
  BUTTONS.RSVP_NO,
  BUTTONS.RSVP_MAYBE,
];
const TEMPLATE_BUTTON_TITLES = [
  "מגיעים 🎉",
  "לא נוכל להגיע",
  "עדיין לא יודעים",
];

export function absoluteMediaUrl(url: string): string {
  if (!url) return "";
  if (/^https?:\/\//i.test(url)) return url;
  return env().APP_BASE_URL.replace(/\/$/, "") + url;
}

/**
 * Invitation template body parameters (must match the template approved in Meta):
 *  {{1}} guest first name, {{2}} couple, {{3}} date, {{4}} time, {{5}} venue + address, {{6}} custom message
 */
export function buildInvitationPayload(
  guest: Pick<Guest, "fullName">,
  s: Settings,
): OutboundPayload {
  const w = weddingContext(s);
  const name = firstName(guest.fullName);
  return {
    type: "template",
    name: s.inviteTemplateName,
    language: s.templateLanguage,
    headerImageUrl: s.invitationImageUrl
      ? absoluteMediaUrl(s.invitationImageUrl)
      : undefined,
    bodyParams: [
      name,
      w.couple,
      w.dateText,
      w.time,
      [w.venueName, w.venueAddress].filter(Boolean).join(", "),
      s.customInviteMessage || "🙂",
    ],
    buttonPayloads: TEMPLATE_BUTTONS,
    rendered: M.invitationText({ firstName: name }, w, s.customInviteMessage),
    renderedButtons: TEMPLATE_BUTTON_TITLES,
  };
}

/** Reminder template params: {{1}} first name, {{2}} couple, {{3}} date, {{4}} RSVP deadline */
export function buildReminderPayload(
  guest: Pick<Guest, "fullName">,
  s: Settings,
): OutboundPayload {
  const w = weddingContext(s);
  const name = firstName(guest.fullName);
  return {
    type: "template",
    name: s.reminderTemplateName,
    language: s.templateLanguage,
    bodyParams: [name, w.couple, w.dateText, w.deadlineText || "בהקדם"],
    buttonPayloads: TEMPLATE_BUTTONS,
    rendered: M.reminderText({ firstName: name }, w),
    renderedButtons: TEMPLATE_BUTTON_TITLES,
  };
}

export type InviteReport = {
  queued: number;
  alreadyInvited: number;
  noConsent: number;
  optedOut: number;
  notFound: number;
};

export async function sendInvitations(
  guestIds: string[],
  opts: { resend?: boolean } = {},
): Promise<InviteReport> {
  const settings = await getSettings();
  const report: InviteReport = {
    queued: 0,
    alreadyInvited: 0,
    noConsent: 0,
    optedOut: 0,
    notFound: 0,
  };
  const guests = await prisma.guest.findMany({
    where: { id: { in: guestIds } },
  });
  report.notFound = guestIds.length - guests.length;

  for (const g of guests) {
    if (g.consentStatus === "OPTED_OUT") {
      report.optedOut++;
      continue;
    }
    if (g.consentStatus !== "GRANTED") {
      report.noConsent++;
      continue;
    }
    const previous = await prisma.message.findMany({
      where: { guestId: g.id, source: "INVITATION" },
      select: { status: true },
    });
    const active = previous.some((m) =>
      ["QUEUED", "SENDING", "SENT", "DELIVERED", "READ"].includes(m.status),
    );
    if (active && !opts.resend) {
      report.alreadyInvited++;
      continue;
    }
    let created = false;
    try {
      ({ created } = await prisma.$transaction(async (tx) => {
        const res = await queueOutbound(tx, {
          guestId: g.id,
          source: "INVITATION",
          payload: buildInvitationPayload(g, settings),
          idempotencyKey: `invite:${g.id}:${previous.length + 1}`,
        });
        if (res.created) {
          const state = readState(g);
          await tx.guest.update({
            where: { id: g.id },
            data: {
              inviteStatus: "QUEUED",
              invitedAt: new Date(),
              reminderCount: 0,
              lastReminderAt: null,
              conversationState:
                state.stage === "not_invited"
                  ? initialState("awaiting_rsvp")
                  : state,
            },
          });
        }
        return res;
      }));
    } catch (err) {
      // Two concurrent sends for the same guest (e.g. a double click): the unique idempotency key
      // lets exactly one win; the other simply counts as "already invited".
      if (!(
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ))
        throw err;
    }
    if (created) report.queued++;
    else report.alreadyInvited++;
  }
  await audit("invitations.queued", {
    actor: "admin",
    details: { ...report, resend: !!opts.resend },
  });
  return report;
}
