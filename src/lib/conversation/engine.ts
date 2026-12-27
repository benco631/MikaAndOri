/**
 * Deterministic RSVP conversation engine.
 *
 * `decide()` is a PURE function: given the current conversation state, the
 * guest, the wedding details and an interpretation of the incoming message,
 * it returns the next state, the guest fields to update and the replies to
 * send. The NLU layer (Claude or rules) only produces the interpretation;
 * it can never write to the database or skip a step.
 *
 * Invariants:
 *  - Attendance becomes CONFIRMED only after the guest confirms a summary.
 *  - Adults/children are never guessed: a total without a breakdown triggers
 *    a question (unless children aren't invited, then total = adults).
 *  - A guest who already confirmed keeps their confirmed numbers until the
 *    new numbers are confirmed.
 */
import { MAX_ADULTS, MAX_CHILDREN, MAX_PARTY } from "../rsvp/questions";
import { M } from "./messages";
import {
  BUTTONS,
  initialState,
  type ConversationState,
  type Decision,
  type GuestContext,
  type GuestUpdate,
  type Interpretation,
  type Pending,
  type Reply,
  type Stage,
  type WeddingContext,
} from "./types";

export const MAX_REASONABLE_TOTAL = 30;
const MAX_UNCLEAR_BEFORE_ESCALATION = 2;

export type EngineInput =
  | { type: "text"; interpretation: Interpretation }
  | { type: "button"; buttonId: string };

const FLOW_STAGES: Stage[] = ["awaiting_adults", "awaiting_children", "awaiting_breakdown", "awaiting_confirmation"];

function emptyPending(): Pending {
  return { adults: null, children: null, total: null };
}

/** The question to (re-)ask for the current stage. */
export function stageQuestion(state: ConversationState): Reply | null {
  switch (state.stage) {
    case "not_invited":
    case "awaiting_rsvp":
    case "undecided":
      return M.askRsvp();
    case "awaiting_adults":
      return M.askAdults(false);
    case "awaiting_children":
      return M.askChildren();
    case "awaiting_breakdown":
      return M.askBreakdown(state.pending.total ?? 0);
    case "awaiting_confirmation":
      return state.pending.adults !== null && state.pending.children !== null
        ? M.summary(state.pending.adults, state.pending.children)
        : M.askAdults(false);
    default:
      return null;
  }
}

/** Translate interactive button presses into interpretations. */
function buttonToInterpretation(buttonId: string, stage: Stage): Interpretation | "stale" {
  const base = { adults: null, children: null, total: null, bare_number: null, ambiguous: false };
  switch (buttonId) {
    case BUTTONS.RSVP_YES:
      return { ...base, intent: "attending" };
    case BUTTONS.RSVP_NO:
      return { ...base, intent: "not_attending" };
    case BUTTONS.RSVP_MAYBE:
      return { ...base, intent: "undecided" };
    case BUTTONS.CONFIRM_YES:
      return stage === "awaiting_confirmation" ? { ...base, intent: "affirmative" } : "stale";
    case BUTTONS.CONFIRM_EDIT:
      return stage === "awaiting_confirmation" ? { ...base, intent: "change_request" } : "stale";
    default:
      return "stale";
  }
}

export function decide(
  prev: ConversationState | null,
  guest: GuestContext,
  wedding: WeddingContext,
  input: EngineInput,
): Decision {
  const state: ConversationState = prev ? structuredClone(prev) : initialState();
  const replies: Reply[] = [];
  const update: GuestUpdate = {};
  let attention: string | undefined;

  const done = (event: string): Decision => ({ state, guestUpdate: update, replies, attention, event });

  if (state.stage === "opted_out") return done("ignored.opted_out");

  let interp: Interpretation;
  if (input.type === "button") {
    const mapped = buttonToInterpretation(input.buttonId, state.stage);
    if (mapped === "stale") {
      const q = stageQuestion(state);
      if (q) replies.push(q);
      else if (guest.rsvpStatus === "CONFIRMED" && guest.adults !== null && guest.children !== null)
        replies.push(M.alreadyConfirmed(guest.adults, guest.children));
      return done("button.stale");
    }
    interp = mapped;
  } else {
    interp = input.interpretation;
  }

  const inFlow = FLOW_STAGES.includes(state.stage);
  const isConfirmed = guest.rsvpStatus === "CONFIRMED";

  // ── Global intents ─────────────────────────────────────────
  switch (interp.intent) {
    case "opt_out":
      state.stage = "opted_out";
      state.pending = emptyPending();
      update.consentStatus = "OPTED_OUT";
      replies.push(M.optedOut());
      return done("guest.opted_out");

    case "not_attending":
      state.stage = "declined";
      state.pending = emptyPending();
      state.unclearCount = 0;
      Object.assign(update, { rsvpStatus: "DECLINED", adults: 0, children: 0, totalAttendees: 0 });
      replies.push(M.declined());
      return done(isConfirmed ? "rsvp.cancelled" : "rsvp.declined");

    case "undecided":
      state.stage = "undecided";
      state.pending = emptyPending();
      state.unclearCount = 0;
      Object.assign(update, { rsvpStatus: "UNDECIDED", adults: null, children: null, totalAttendees: null });
      replies.push(M.undecided(wedding));
      return done("rsvp.undecided");

    case "ask_details": {
      replies.push(M.details(wedding));
      const q = inFlow || state.stage === "awaiting_rsvp" ? stageQuestion(state) : null;
      if (q) replies.push(q);
      return done("guest.asked_details");
    }
  }

  // ── Stage-specific handling of yes / no / chit-chat ───────
  const hasNumbers =
    interp.adults !== null || interp.children !== null || interp.total !== null || interp.bare_number !== null;

  if (!hasNumbers) {
    switch (interp.intent) {
      case "affirmative":
      case "attending":
        if (state.stage === "awaiting_confirmation" && state.pending.adults !== null && state.pending.children !== null) {
          return confirm(state, update, replies, wedding, isConfirmed, done);
        }
        if (state.stage === "awaiting_children" && interp.intent === "affirmative") {
          replies.push(M.askHowManyChildren());
          state.unclearCount = 0;
          return done("flow.children_yes");
        }
        if (inFlow) break; // e.g. "כן" when asked how many adults → clarify below
        if (isConfirmed && guest.adults !== null && guest.children !== null) {
          if (interp.intent === "attending") replies.push(M.alreadyConfirmed(guest.adults, guest.children));
          return done("noop.already_confirmed");
        }
        state.stage = "awaiting_adults";
        state.pending = emptyPending();
        state.unclearCount = 0;
        replies.push(M.askAdults(true));
        return done("flow.attending");

      case "negative":
        if (state.stage === "awaiting_children") {
          interp = { ...interp, children: 0 };
          break; // continue to numbers handling with children = 0
        }
        if (state.stage === "awaiting_confirmation" || state.stage === "awaiting_breakdown") {
          state.stage = "awaiting_adults";
          state.pending = emptyPending();
          replies.push(M.startEdit());
          return done("flow.edit");
        }
        if (state.stage === "awaiting_rsvp" || state.stage === "undecided" || state.stage === "not_invited") {
          state.stage = "declined";
          state.pending = emptyPending();
          Object.assign(update, { rsvpStatus: "DECLINED", adults: 0, children: 0, totalAttendees: 0 });
          replies.push(M.declined());
          return done("rsvp.declined");
        }
        break;

      case "change_request":
        state.stage = "awaiting_adults";
        state.pending = emptyPending();
        state.unclearCount = 0;
        replies.push(M.startEdit());
        return done("flow.edit");

      case "greeting_or_thanks":
        if (!inFlow && (state.stage === "confirmed" || state.stage === "declined")) return done("noop.thanks");
        break;
    }
  }

  const effectiveHasNumbers = hasNumbers || interp.children !== null;

  if (!effectiveHasNumbers) {
    return unclear(state, replies, interp, done, (reason) => (attention = reason));
  }

  // ── Numbers ────────────────────────────────────────────────
  const pending: Pending = inFlow ? { ...state.pending } : emptyPending();
  const msgHasBreakdown = interp.adults !== null || interp.children !== null;

  if (interp.total !== null && !msgHasBreakdown) {
    pending.total = interp.total;
    pending.adults = null;
    pending.children = null;
  } else {
    if (interp.adults !== null) pending.adults = interp.adults;
    if (interp.children !== null) pending.children = interp.children;
    if (interp.total !== null) pending.total = interp.total;
    else if (msgHasBreakdown && state.stage !== "awaiting_breakdown") pending.total = null;
  }

  if (interp.bare_number !== null) {
    const n = interp.bare_number;
    switch (state.stage) {
      case "awaiting_adults":
        pending.adults = n;
        break;
      case "awaiting_children":
        pending.children = n;
        break;
      case "awaiting_breakdown":
        pending.adults = n;
        break;
      default:
        pending.total = n;
        pending.adults = null;
        pending.children = null;
    }
  }

  return resolveNumbers(state, pending, guest, wedding, update, replies, isConfirmed, done, (r) => (attention = r));
}

function resolveNumbers(
  state: ConversationState,
  p: Pending,
  guest: GuestContext,
  wedding: WeddingContext,
  update: GuestUpdate,
  replies: Reply[],
  isConfirmed: boolean,
  done: (e: string) => Decision,
  flag: (reason: string) => void,
): Decision {
  state.unclearCount = 0;

  if (!wedding.childrenInvited) {
    if (p.children !== null && p.children > 0) {
      replies.push(M.adultsOnly());
      flag("אורח/ת ציינו ילדים באירוע למבוגרים בלבד");
    }
    if (p.total !== null && p.adults === null) p.adults = p.total;
    p.children = 0;
  }

  if (p.total !== null) {
    if (p.total > MAX_REASONABLE_TOTAL) return tooMany(state, replies, done, flag);
    if (p.total > MAX_PARTY) return overMax(state, replies, wedding, p.total, done, flag);
    if (p.adults !== null && p.children !== null && p.adults + p.children !== p.total) {
      state.stage = "awaiting_adults";
      state.pending = emptyPending();
      replies.push(M.sumMismatch());
      return done("flow.mismatch");
    }
    if (p.total === 1 && p.adults === null) {
      p.adults = 1;
      p.children = 0;
    } else if (p.adults !== null && p.children === null) {
      p.children = p.total - p.adults;
    } else if (p.children !== null && p.adults === null) {
      p.adults = p.total - p.children;
    }
    if ((p.adults !== null && p.adults < 0) || (p.children !== null && p.children < 0)) {
      state.stage = "awaiting_adults";
      state.pending = emptyPending();
      replies.push(M.sumMismatch());
      return done("flow.mismatch");
    }
    if (p.adults === null || p.children === null) {
      state.stage = "awaiting_breakdown";
      state.pending = { adults: null, children: null, total: p.total };
      replies.push(M.askBreakdown(p.total));
      return done("flow.ask_breakdown");
    }
  }

  if (p.adults === null) {
    state.stage = "awaiting_adults";
    state.pending = p;
    replies.push(M.askAdults(false));
    return done("flow.ask_adults");
  }
  if (p.adults < 1) {
    state.stage = "awaiting_adults";
    state.pending = { ...p, adults: null, total: null };
    replies.push(M.needAdult());
    return done("flow.need_adult");
  }
  if (p.children === null) {
    state.stage = "awaiting_children";
    state.pending = p;
    replies.push(M.askChildren());
    return done("flow.ask_children");
  }

  const total = p.adults + p.children;
  if (total > MAX_REASONABLE_TOTAL) return tooMany(state, replies, done, flag);
  if (p.adults > MAX_ADULTS || p.children > MAX_CHILDREN) return overMax(state, replies, wedding, total, done, flag);

  state.stage = "awaiting_confirmation";
  state.pending = { adults: p.adults, children: p.children, total };
  replies.push(M.summary(p.adults, p.children));
  return done(isConfirmed ? "flow.change_summary" : "flow.summary");
}

function confirm(
  state: ConversationState,
  update: GuestUpdate,
  replies: Reply[],
  wedding: WeddingContext,
  wasConfirmed: boolean,
  done: (e: string) => Decision,
): Decision {
  const adults = state.pending.adults!;
  const children = state.pending.children!;
  Object.assign(update, { rsvpStatus: "CONFIRMED", adults, children, totalAttendees: adults + children });
  state.stage = "confirmed";
  state.pending = emptyPending();
  state.unclearCount = 0;
  state.escalated = false;
  replies.push(M.confirmed(adults, children, wedding));
  return done(wasConfirmed ? "rsvp.updated" : "rsvp.confirmed");
}

function overMax(
  state: ConversationState,
  replies: Reply[],
  wedding: WeddingContext,
  requested: number,
  done: (e: string) => Decision,
  flag: (r: string) => void,
): Decision {
  state.stage = "awaiting_adults";
  state.pending = emptyPending();
  replies.push(M.overMax(MAX_ADULTS, wedding.childrenInvited ? MAX_CHILDREN : 0));
  flag(`ביקשו ${requested} מקומות, מעל המקסימום לאישור`);
  return done("flow.over_max");
}

function tooMany(
  state: ConversationState,
  replies: Reply[],
  done: (e: string) => Decision,
  flag: (r: string) => void,
): Decision {
  state.stage = "awaiting_adults";
  state.pending = emptyPending();
  replies.push(M.tooMany());
  flag("מספר אורחים חריג");
  return done("flow.too_many");
}

function unclear(
  state: ConversationState,
  replies: Reply[],
  interp: Interpretation,
  done: (e: string) => Decision,
  flag: (r: string) => void,
): Decision {
  const terminal = state.stage === "confirmed" || state.stage === "declined";
  if (terminal) {
    // An unrelated question after the RSVP is complete → forward to the couple once.
    if (interp.intent === "greeting_or_thanks") return done("noop.thanks");
    flag("הודעה שדורשת מענה אנושי");
    if (!state.escalated) {
      state.escalated = true;
      replies.push(M.forwardedToCouple());
    }
    return done("flow.forwarded");
  }

  if (state.escalated) {
    flag("הודעה שלא הובנה (לאחר העברה לטיפול)");
    return done("flow.unclear_silent");
  }

  state.unclearCount += 1;
  if (state.unclearCount > MAX_UNCLEAR_BEFORE_ESCALATION) {
    state.escalated = true;
    flag("האורח/ת לא הובנו מספר פעמים");
    replies.push(M.escalated());
    return done("flow.escalated");
  }
  const q = stageQuestion(state);
  if (q) replies.push(M.clarify(q));
  return done("flow.clarify");
}
