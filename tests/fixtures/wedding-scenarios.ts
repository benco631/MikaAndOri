/**
 * Deterministic 300-guest wedding simulation (fictional data only).
 * Each guest gets a scenario: a scripted list of WhatsApp replies and the
 * exact outcome the system must reach. Used by the integration test and by
 * scripts/simulate-wedding.ts (dev database + browser audit).
 */
import { BUTTONS } from "@/lib/conversation/types";

export type Step = string | { button: string; template?: boolean } | { duplicate: string };

export type Expected = {
  status: "PENDING" | "CONFIRMED" | "DECLINED" | "UNDECIDED";
  adults?: number;
  children?: number;
  attention?: boolean;
  optedOut?: boolean;
};

export type Scenario = {
  key: string;
  steps: Step[];
  expected: Expected;
  maxGuests?: number | null;
  consent?: boolean; // default true
  failDelivery?: boolean; // invitation delivery fails
  invite?: boolean; // default true
};

const tb = (id: string) => ({ button: id, template: true });
const b = (id: string) => ({ button: id });

export const SCENARIOS: Scenario[] = [
  { key: "couple", steps: ["אני ואשתי מגיעים", "בלי ילדים", "כן"], expected: { status: "CONFIRMED", adults: 2, children: 0 } },
  { key: "alone", steps: ["מגיע לבד", "נכון"], expected: { status: "CONFIRMED", adults: 1, children: 0 } },
  { key: "family", steps: ["מגיעים זוג פלוס שני ילדים", b(BUTTONS.CONFIRM_YES)], expected: { status: "CONFIRMED", adults: 2, children: 2 } },
  { key: "total_then_split", steps: ["אנחנו ארבעה", "2", "כן"], expected: { status: "CONFIRMED", adults: 2, children: 2 } },
  { key: "buttons_step_by_step", steps: [tb(BUTTONS.RSVP_YES), "3", "1", b(BUTTONS.CONFIRM_YES)], expected: { status: "CONFIRMED", adults: 3, children: 1 } },
  { key: "partner_plus_one", steps: ["אני +1", "לא", "מאשר"], expected: { status: "CONFIRMED", adults: 2, children: 0 } },
  { key: "single_parent", steps: ["אני והילדים", "שלושה", "כן"], expected: { status: "CONFIRMED", adults: 1, children: 3 } },
  { key: "decline_text", steps: ["בסוף לא נוכל להגיע"], expected: { status: "DECLINED", adults: 0, children: 0 } },
  { key: "decline_button", steps: [tb(BUTTONS.RSVP_NO)], expected: { status: "DECLINED", adults: 0, children: 0 } },
  { key: "undecided", steps: ["עדיין לא יודע"], expected: { status: "UNDECIDED" } },
  { key: "undecided_button", steps: [tb(BUTTONS.RSVP_MAYBE)], expected: { status: "UNDECIDED" } },
  { key: "change_3_to_2", steps: ["שלושה מבוגרים", "בלי ילדים", "כן", "תשנה אותנו משלושה לשניים", "2", "כן"], expected: { status: "CONFIRMED", adults: 2, children: 0 } },
  { key: "cancel_after_confirm", steps: ["מגיע לבד", "כן", "בסוף לא נוכל להגיע"], expected: { status: "DECLINED", adults: 0, children: 0 } },
  { key: "decline_then_attend", steps: [tb(BUTTONS.RSVP_NO), "בעצם נגיע, אני ובעלי בלי ילדים", "כן"], expected: { status: "CONFIRMED", adults: 2, children: 0 } },
  { key: "undecided_then_attend", steps: ["לא בטוח עדיין", "מגיעים זוג", "בלי ילדים", "כן"], expected: { status: "CONFIRMED", adults: 2, children: 0 } },
  { key: "ambiguous_then_clear", steps: ["בננה", "אני ואשתי והילדים", "שלושה", "כן"], expected: { status: "CONFIRMED", adults: 2, children: 3 } },
  { key: "ambiguous_escalated", steps: ["בננה", "קקטוס", "חלון"], expected: { status: "PENDING", attention: true } },
  { key: "stopped_mid_flow", steps: ["אני ואשתי"], expected: { status: "PENDING" } },
  { key: "summary_not_confirmed", steps: ["זוג ושני ילדים"], expected: { status: "PENDING" } },
  { key: "correction_in_summary", steps: ["זוג ושני ילדים", "בעצם רק ילד אחד", "כן"], expected: { status: "CONFIRMED", adults: 2, children: 1 } },
  { key: "edit_button", steps: ["זוג ושני ילדים", b(BUTTONS.CONFIRM_EDIT), "2", "בלי ילדים", "כן"], expected: { status: "CONFIRMED", adults: 2, children: 0 } },
  { key: "over_max_then_ok", maxGuests: 2, steps: ["זוג ושני ילדים", "אנחנו שניים", "2", "כן"], expected: { status: "CONFIRMED", adults: 2, children: 0, attention: true } },
  { key: "question_first", steps: ["איפה האולם?", "מגיע לבד", "כן"], expected: { status: "CONFIRMED", adults: 1, children: 0 } },
  { key: "duplicate_webhook", steps: [{ duplicate: "מגיע לבד" }, { duplicate: "כן" }], expected: { status: "CONFIRMED", adults: 1, children: 0 } },
  { key: "opt_out", steps: ["תסירו אותי מהרשימה"], expected: { status: "PENDING", optedOut: true } },
  { key: "thanks_after_confirm", steps: ["מגיע לבד", "כן", "תודה רבה!!"], expected: { status: "CONFIRMED", adults: 1, children: 0 } },
  { key: "no_response", steps: [], expected: { status: "PENDING" } },
  { key: "no_consent", consent: false, steps: [], expected: { status: "PENDING" } },
  { key: "failed_delivery", failDelivery: true, steps: [], expected: { status: "PENDING", attention: true } },
  { key: "not_invited_yet", invite: false, steps: [], expected: { status: "PENDING" } },
];

const FIRST = ["אביגיל", "נועם", "תמר", "יונתן", "שירה", "איתי", "מאיה", "עומר", "רוני", "דניאל", "הילה", "אורי", "ליאור", "עדי", "גיא", "נטע", "אלון", "יעל", "רועי", "שני"];
const LAST = ["כהן", "לוי", "מזרחי", "פרץ", "ביטון", "דהן", "אברהם", "פרידמן", "שפירא", "גולן", "אזולאי", "חדד", "קפלן", "סגל", "רוזן"];
const GROUPS = ["משפחת הכלה", "משפחת החתן", "חברים", "עבודה", "צבא", "שכנים"];

/** Small deterministic PRNG so every run produces the same wedding. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

export type SimGuest = { fullName: string; phone: string; group: string; maxGuests: number | null; scenario: Scenario };

export function buildWedding(count = 300, seed = 20270610): SimGuest[] {
  const r = rng(seed);
  const guests: SimGuest[] = [];
  for (let i = 0; i < count; i++) {
    const scenario = SCENARIOS[i % SCENARIOS.length];
    // Fictional numbers in the 05X-555-XXXX style, unique per guest.
    const prefix = ["50", "52", "53", "54", "58"][i % 5];
    const phone = `+972${prefix}555${String(1000 + i).padStart(4, "0")}`;
    const needed = (scenario.expected.adults ?? 0) + (scenario.expected.children ?? 0);
    const maxGuests = scenario.maxGuests !== undefined ? scenario.maxGuests : r() < 0.4 ? Math.max(needed, 2) + Math.floor(r() * 3) : null;
    guests.push({
      fullName: `${FIRST[Math.floor(r() * FIRST.length)]} ${LAST[Math.floor(r() * LAST.length)]}`,
      phone,
      group: GROUPS[Math.floor(r() * GROUPS.length)],
      maxGuests,
      scenario,
    });
  }
  return guests;
}

export function expectedStats(guests: SimGuest[]) {
  const confirmed = guests.filter((g) => g.scenario.expected.status === "CONFIRMED");
  return {
    totalContacts: guests.length,
    confirmedContacts: confirmed.length,
    confirmedAdults: confirmed.reduce((a, g) => a + (g.scenario.expected.adults ?? 0), 0),
    confirmedChildren: confirmed.reduce((a, g) => a + (g.scenario.expected.children ?? 0), 0),
    confirmedAttendees: confirmed.reduce((a, g) => a + (g.scenario.expected.adults ?? 0) + (g.scenario.expected.children ?? 0), 0),
    declined: guests.filter((g) => g.scenario.expected.status === "DECLINED").length,
    undecided: guests.filter((g) => g.scenario.expected.status === "UNDECIDED").length,
    optedOut: guests.filter((g) => g.scenario.expected.optedOut).length,
    noConsent: guests.filter((g) => g.scenario.consent === false).length,
    notInvited: guests.filter((g) => g.scenario.invite === false || g.scenario.consent === false).length,
    failedDeliveries: guests.filter((g) => g.scenario.failDelivery).length,
    invitedCapacity: guests.reduce((a, g) => a + (g.maxGuests ?? 0), 0),
  };
}
