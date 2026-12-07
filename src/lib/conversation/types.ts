import { z } from "zod";

/**
 * What the NLU layer (rules or Claude) may say about a message.
 * It is ONLY a description of the message – it never decides state.
 */
export const IntentSchema = z.enum([
  "attending", // wants to come (may include numbers)
  "not_attending", // declines / cancels
  "undecided", // not sure yet
  "affirmative", // yes / correct / confirm
  "negative", // no (meaning depends on the question asked)
  "provide_numbers", // only numbers / headcount
  "change_request", // wants to change an earlier answer
  "opt_out", // stop messaging me
  "ask_details", // asks about date/venue/address/directions
  "greeting_or_thanks",
  "other", // unrelated / not understood
]);
export type Intent = z.infer<typeof IntentSchema>;

const count = z.number().int().min(0).max(99).nullable();

export const InterpretationSchema = z.object({
  intent: IntentSchema,
  /** Adults explicitly stated or unambiguously implied (e.g. "לבד" = 1, "אני ואשתי" = 2). Null if unknown. */
  adults: count,
  /** Children explicitly stated ("בלי ילדים" = 0). Null if unknown. */
  children: count,
  /** Total headcount when stated without breakdown ("אנחנו ארבעה" = 4). Null if unknown. */
  total: count,
  /** A lone number whose meaning depends on the question that was asked ("3"). */
  bare_number: count,
  /** True when the message is unclear and the guest should be asked to clarify. */
  ambiguous: z.boolean(),
});
export type Interpretation = z.infer<typeof InterpretationSchema>;

export const STAGES = [
  "not_invited",
  "awaiting_rsvp",
  "awaiting_adults",
  "awaiting_children",
  "awaiting_breakdown",
  "awaiting_confirmation",
  "confirmed",
  "declined",
  "undecided",
  "opted_out",
] as const;
export type Stage = (typeof STAGES)[number];

export type Pending = { adults: number | null; children: number | null; total: number | null };

export const ConversationStateSchema = z.object({
  stage: z.enum(STAGES),
  pending: z.object({ adults: count, children: count, total: count }),
  unclearCount: z.number().int().min(0),
  escalated: z.boolean(),
});
export type ConversationState = z.infer<typeof ConversationStateSchema>;

export const BUTTONS = {
  RSVP_YES: "rsvp_yes",
  RSVP_NO: "rsvp_no",
  RSVP_MAYBE: "rsvp_maybe",
  CONFIRM_YES: "confirm_yes",
  CONFIRM_EDIT: "confirm_edit",
} as const;
export type ButtonId = (typeof BUTTONS)[keyof typeof BUTTONS];

export type Reply =
  | { kind: "text"; text: string }
  | { kind: "buttons"; text: string; buttons: { id: ButtonId; title: string }[] };

/** Everything the engine needs to know about the guest. */
export type GuestContext = {
  firstName: string;
  rsvpStatus: "PENDING" | "CONFIRMED" | "DECLINED" | "UNDECIDED";
  adults: number | null;
  children: number | null;
  maxGuests: number | null;
};

/** Everything the engine needs to know about the wedding. */
export type WeddingContext = {
  couple: string;
  dateText: string;
  time: string;
  venueName: string;
  venueAddress: string;
  mapsLink: string;
  deadlineText: string;
  childrenInvited: boolean;
};

export type GuestUpdate = {
  rsvpStatus?: "PENDING" | "CONFIRMED" | "DECLINED" | "UNDECIDED";
  adults?: number | null;
  children?: number | null;
  totalAttendees?: number | null;
  consentStatus?: "OPTED_OUT";
};

export type Decision = {
  state: ConversationState;
  guestUpdate: GuestUpdate;
  replies: Reply[];
  /** Set when an admin should look at this conversation. */
  attention?: string;
  /** Machine-readable event for the audit log. */
  event: string;
};

export function initialState(stage: Stage = "awaiting_rsvp"): ConversationState {
  return { stage, pending: { adults: null, children: null, total: null }, unclearCount: 0, escalated: false };
}
