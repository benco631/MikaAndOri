/**
 * Public RSVP website: what a guest may see and the server-side rules for what they may submit.
 *
 * Every rule the form shows in the browser is enforced again here. A submission runs in one
 * transaction with the guest row locked (SELECT … FOR UPDATE), so concurrent submissions from
 * several devices are applied one after the other, and a re-sent form (same submissionId) is
 * stored only once. The guest row holds the current answer; RsvpResponse keeps the full history.
 */
import { z } from "zod";
import { Prisma, type Guest } from "@/generated/prisma/client";
import { prisma } from "../db";
import { audit } from "../audit";
import { getSettings, coupleNames, formatHebrewDate, type Settings } from "../settings";
import { firstName } from "../conversation/context";
import { initialState } from "../conversation/types";
import { people } from "../conversation/messages";
import { isWellFormedToken } from "./links";
import { stripEmoji } from "./text";
import { parsePhotos, splitHero } from "../photos-shared";
import { ALLERGY_MAX, EMPTY_EXTRAS, ExtrasError, MAX_ADULTS, MAX_CHILDREN, PICKUP_MAX, validateExtras, type Extras } from "./questions";
import { buildIcs, googleCalendarUrl, navigationLinks, rsvpDeadlinePassed, weddingIsOver, weddingStart } from "./time";

/** Upper bound when the guest has no individual limit. */
export const DEFAULT_MAX_PARTY = 20;

export type Phase = "RSVP" | "SAVE_THE_DATE";
export type ClosedReason = "disabled" | "deadline" | "over" | null;

const clean = (max: number) =>
  z
    .string()
    .max(max * 2)
    .transform((s) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max))
    .optional()
    .nullable();

export const RsvpInputSchema = z.object({
  status: z.enum(["CONFIRMED", "DECLINED", "UNDECIDED"]),
  adults: z.number().int().min(0).max(99).optional().nullable(),
  children: z.number().int().min(0).max(99).optional().nullable(),
  /** Legacy free-text dietary note from older clients – accepted, no longer stored. */
  dietary: clean(300),
  message: clean(1000),
  dietChoices: z.array(z.string().max(20)).max(5).optional().nullable(),
  veganMeals: z.number().int().min(0).max(99).optional().nullable(),
  vegetarianMeals: z.number().int().min(0).max(99).optional().nullable(),
  kidsMeals: z.number().int().min(0).max(99).optional().nullable(),
  allergyDetails: clean(ALLERGY_MAX),
  needsTransport: z.boolean().optional().nullable(),
  transportPickup: clean(PICKUP_MAX),
  submissionId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/).optional(),
});
export type RsvpInput = z.infer<typeof RsvpInputSchema>;

export class RsvpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code: string,
  ) {
    super(message);
  }
}

export function partyLimit(g: Pick<Guest, "maxGuests">): number {
  return g.maxGuests && g.maxGuests > 0 ? g.maxGuests : DEFAULT_MAX_PARTY;
}

export function closedReason(s: Settings, phase: Phase, now = new Date()): ClosedReason {
  if (!s.publicRsvpEnabled) return "disabled";
  if (weddingIsOver(s.weddingDate, now)) return "over";
  if (phase === "RSVP" && rsvpDeadlinePassed(s.rsvpDeadline, now)) return "deadline";
  return null;
}

export function currentPhase(s: Settings): Phase {
  return s.rsvpPhase === "SAVE_THE_DATE" ? "SAVE_THE_DATE" : "RSVP";
}

/** Validate numbers for a status. Returns the values to store. */
export function validateCounts(
  input: Pick<RsvpInput, "status" | "adults" | "children">,
  guest: Pick<Guest, "maxGuests">,
  s: Pick<Settings, "childrenInvited">,
  phase: Phase,
): { adults: number | null; children: number | null } {
  if (input.status === "DECLINED") return { adults: 0, children: 0 };
  if (input.status === "UNDECIDED") return { adults: null, children: null };
  const adults = input.adults ?? null;
  const children = input.children ?? 0;
  if (adults === null || adults < 1) {
    if (phase === "SAVE_THE_DATE" && adults === null) return { adults: null, children: null }; // estimate is optional
    throw new RsvpError(400, "יש לבחור לפחות מבוגר אחד (כולל את המוזמן/ת)", "need_adult");
  }
  if (!s.childrenInvited && children > 0) throw new RsvpError(400, "האירוע מיועד למבוגרים בלבד", "adults_only");
  const limit = partyLimit(guest);
  if (adults + children > limit) {
    throw new RsvpError(400, `ההזמנה היא עבור עד ${limit} ${limit === 1 ? "אורח" : "אורחים"}`, "over_limit");
  }
  if (adults > MAX_ADULTS) throw new RsvpError(400, `אפשר לאשר עד ${MAX_ADULTS} מבוגרים`, "too_many_adults");
  if (children > MAX_CHILDREN) throw new RsvpError(400, `אפשר לאשר עד ${MAX_CHILDREN} ילדים`, "too_many_children");
  return { adults, children };
}

function summaryText(status: string, adults: number | null, children: number | null, phase: Phase): string {
  const prefix = phase === "SAVE_THE_DATE" ? "שמרו את התאריך: " : "אתר: ";
  if (status === "DECLINED") return prefix + "לא מגיעים";
  if (status === "UNDECIDED") return prefix + "עדיין לא יודעים";
  if (adults === null) return prefix + "מתכננים להגיע";
  return `${prefix}מגיעים – ${people(adults, children ?? 0)} (סה״כ ${adults + (children ?? 0)})`;
}

export type PublicGuest = {
  firstName: string;
  fullName: string;
  limit: number;
  status: "PENDING" | "CONFIRMED" | "DECLINED" | "UNDECIDED";
  adults: number | null;
  children: number | null;
  message: string;
  lastSubmittedAt: string | null;
} & Extras;

export function publicGuest(g: Guest, phase: Phase): PublicGuest {
  const std = phase === "SAVE_THE_DATE";
  return {
    firstName: stripEmoji(firstName(g.fullName)),
    fullName: stripEmoji(g.fullName),
    limit: partyLimit(g),
    status: std ? g.stdStatus : g.rsvpStatus,
    adults: std ? g.stdAdults : g.adults,
    children: std ? g.stdChildren : g.children,
    message: g.guestMessage ?? "",
    dietChoices: (g.dietChoices ?? []) as Extras["dietChoices"],
    veganMeals: g.veganMeals ?? null,
    vegetarianMeals: g.vegetarianMeals ?? null,
    kidsMeals: g.kidsMeals ?? null,
    allergyDetails: g.allergyDetails ?? null,
    needsTransport: g.needsTransport ?? null,
    transportPickup: g.transportPickup ?? null,
    lastSubmittedAt: (std ? g.stdRespondedAt : g.rsvpLastSubmittedAt)?.toISOString() ?? null,
  };
}

/** Everything the public page needs. Contains only this guest's own data and public wedding details. */
export function publicView(g: Guest, s: Settings, now = new Date()) {
  const phase = currentPhase(s);
  const { hero, gallery } = splitHero(parsePhotos(s.photos), s.heroPhotoId);
  return {
    phase,
    closed: closedReason(s, phase, now),
    guest: publicGuest(g, phase),
    wedding: {
      couple: stripEmoji(coupleNames(s)),
      brideName: stripEmoji(s.brideName),
      groomName: stripEmoji(s.groomName),
      dateText: s.weddingDate ? formatHebrewDate(s.weddingDate) : "",
      /** "29.07.2027" */
      dateShort: s.weddingDate ? s.weddingDate.split("-").reverse().join(".") : "",
      time: s.weddingTime,
      startsAt: weddingStart(s)?.toISOString() ?? null,
      venueName: stripEmoji(s.venueName),
      venueAddress: stripEmoji(s.venueAddress),
      deadlineText: s.rsvpDeadline ? formatHebrewDate(s.rsvpDeadline) : "",
      childrenInvited: s.childrenInvited,
      invitationImageUrl: s.invitationImageUrl,
      coverImageUrl: s.coverImageUrl,
      headline: stripEmoji(s.websiteHeadline),
      intro: stripEmoji(s.websiteIntro),
      greeting: stripEmoji((s.websiteGreeting || "{name}, נשמח לחגוג איתך!").replaceAll("{name}", firstName(g.fullName))),
      thankYouAttending: stripEmoji(s.thankYouAttending),
      thankYouDeclined: stripEmoji(s.thankYouDeclined),
      footer: stripEmoji(s.websiteFooter),
      showCountdown: s.showCountdown,
      askDietary: s.askDietary,
      dietaryRequired: s.dietaryRequired,
      askTransport: s.askTransport,
      transportRequired: s.transportRequired,
      askNotes: s.askNotes,
      nav: navigationLinks(s),
      googleCalendar: googleCalendarUrl(s),
      hasCalendar: !!buildIcs(s, "x"),
      heroPhoto: hero ? { ...hero, alt: stripEmoji(hero.alt) } : null,
      gallery: gallery.map((p) => ({ ...p, alt: stripEmoji(p.alt) })),
      theme: { background: s.themeBackground, surface: s.themeSurface, primary: s.themePrimary, accent: s.themeAccent },
    },
  };
}
export type PublicView = ReturnType<typeof publicView>;

/**
 * Apply a guest's submission. Throws RsvpError for anything the guest must fix or that is not
 * allowed (unknown/revoked link, closed, over the limit…).
 */
export async function submitRsvp(token: string, raw: unknown, now = new Date()): Promise<{ view: PublicView; duplicate: boolean }> {
  if (!isWellFormedToken(token)) throw new RsvpError(404, "הקישור אינו תקף", "invalid_link");
  const parsed = RsvpInputSchema.safeParse(raw);
  if (!parsed.success) throw new RsvpError(400, "הפרטים שנשלחו אינם תקינים", "invalid_input");
  const input = parsed.data;
  const s = await getSettings();
  const phase = currentPhase(s);
  const closed = closedReason(s, phase, now);

  const run = async () =>
    prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Guest" WHERE "rsvpToken" = ${token} FOR UPDATE`;
      if (rows.length === 0) throw new RsvpError(404, "הקישור אינו תקף", "invalid_link");
      const guest = await tx.guest.findUniqueOrThrow({ where: { id: rows[0].id } });

      if (input.submissionId) {
        const prev = await tx.rsvpResponse.findUnique({ where: { submissionId: input.submissionId }, select: { guestId: true } });
        if (prev) {
          if (prev.guestId !== guest.id) throw new RsvpError(409, "הבקשה נדחתה", "conflict");
          return { guest, duplicate: true };
        }
      }
      if (closed === "disabled") throw new RsvpError(403, "אישורי ההגעה סגורים כרגע", "closed");
      if (closed === "over") throw new RsvpError(403, "האירוע כבר התקיים", "over");
      if (closed === "deadline") throw new RsvpError(403, "המועד האחרון לאישור הגעה עבר. לשינויים פנו לזוג.", "deadline");

      const { adults, children } = validateCounts(input, guest, s, phase);
      const message = s.askNotes ? input.message || null : null;
      // Dietary / transport questions belong to a confirmed final answer only. Not attending (or not
      // sure) clears them; questions the admin turned off keep whatever was stored before.
      let extras: Partial<Extras> = {};
      if (phase === "RSVP") {
        if (input.status === "CONFIRMED") {
          const v = validateExtras(input, s, (adults ?? 0) + (children ?? 0), children ?? 0);
          extras = { ...(v.diet ?? {}), ...(v.transport ?? {}) };
        } else {
          const { dietChoices, veganMeals, vegetarianMeals, kidsMeals, allergyDetails, needsTransport, transportPickup } = EMPTY_EXTRAS;
          extras = {
            ...(s.askDietary ? { dietChoices, veganMeals, vegetarianMeals, kidsMeals, allergyDetails } : {}),
            ...(s.askTransport ? { needsTransport, transportPickup } : {}),
          };
        }
      }

      await tx.rsvpResponse.create({
        data: {
          guestId: guest.id,
          phase: phase === "SAVE_THE_DATE" ? "SAVE_THE_DATE" : "FINAL",
          status: input.status,
          adults,
          children,
          message,
          ...extras,
          source: "web",
          submissionId: input.submissionId ?? null,
        },
      });

      const common: Prisma.GuestUpdateInput = {
        lastResponseAt: now,
        lastResponseText: summaryText(input.status, adults, children, phase),
        ...(s.askNotes ? { guestMessage: message } : {}),
        ...extras,
        // A new website answer replaces the old free-text dietary note.
        ...(phase === "RSVP" && s.askDietary ? { dietary: null } : {}),
      };
      const data: Prisma.GuestUpdateInput =
        phase === "SAVE_THE_DATE"
          ? { ...common, stdStatus: input.status, stdAdults: adults, stdChildren: children, stdRespondedAt: now }
          : {
              ...common,
              rsvpStatus: input.status,
              adults,
              children,
              totalAttendees: adults === null || children === null ? null : adults + children,
              rsvpSource: "web",
              rsvpFirstSubmittedAt: guest.rsvpFirstSubmittedAt ?? now,
              rsvpLastSubmittedAt: now,
              rsvpSubmissionCount: { increment: 1 },
              // Keep the optional legacy chatbot consistent with the answer given on the website.
              ...(guest.consentStatus !== "OPTED_OUT"
                ? { conversationState: initialState(input.status === "CONFIRMED" ? "confirmed" : input.status === "DECLINED" ? "declined" : "undecided") }
                : {}),
            };
      const updated = await tx.guest.update({ where: { id: guest.id }, data });
      await audit(
        phase === "SAVE_THE_DATE" ? "rsvp.save_the_date_submitted" : "rsvp.submitted",
        {
          actor: "guest",
          entityType: "Guest",
          entityId: guest.id,
          details: { from: phase === "SAVE_THE_DATE" ? guest.stdStatus : guest.rsvpStatus, to: input.status, adults, children, source: "web" },
        },
        tx,
      );
      return { guest: updated, duplicate: false };
    });

  let result: { guest: Guest; duplicate: boolean };
  try {
    result = await run();
  } catch (err) {
    // The same submissionId raced in from two requests: the unique index lets one win.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002" && input.submissionId) {
      const g = await prisma.guest.findUnique({ where: { rsvpToken: token } });
      if (!g) throw new RsvpError(404, "הקישור אינו תקף", "invalid_link");
      result = { guest: g, duplicate: true };
    } else if (err instanceof ExtrasError) {
      throw new RsvpError(400, err.message, err.code);
    } else throw err;
  }
  return { view: publicView(result.guest, s, now), duplicate: result.duplicate };
}
