import type { Guest } from "@/generated/prisma/client";
import { coupleNames, formatHebrewDate, type Settings } from "../settings";
import { ConversationStateSchema, initialState, type ConversationState, type GuestContext, type WeddingContext } from "./types";

export function weddingContext(s: Settings): WeddingContext {
  const deadline = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.rsvpDeadline);
  return {
    couple: coupleNames(s),
    dateText: s.weddingDate ? formatHebrewDate(s.weddingDate) : "",
    time: s.weddingTime,
    venueName: s.venueName,
    venueAddress: s.venueAddress,
    mapsLink: s.mapsLink,
    deadlineText: deadline ? `${+deadline[3]}.${+deadline[2]}` : "",
    childrenInvited: s.childrenInvited,
  };
}

export function firstName(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] || fullName;
}

export function guestContext(g: Guest): GuestContext {
  return {
    firstName: firstName(g.fullName),
    rsvpStatus: g.rsvpStatus,
    adults: g.adults,
    children: g.children,
    maxGuests: g.maxGuests,
  };
}

/** Read the stored conversation state, deriving a sensible one for legacy/admin-edited guests. */
export function readState(g: Guest): ConversationState {
  const parsed = ConversationStateSchema.safeParse(g.conversationState);
  if (parsed.success) return parsed.data;
  if (g.consentStatus === "OPTED_OUT") return initialState("opted_out");
  switch (g.rsvpStatus) {
    case "CONFIRMED":
      return initialState("confirmed");
    case "DECLINED":
      return initialState("declined");
    case "UNDECIDED":
      return initialState("undecided");
    default:
      return initialState(g.invitedAt ? "awaiting_rsvp" : "not_invited");
  }
}
