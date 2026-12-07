import { describe, it, expect } from "vitest";
import { decide, type EngineInput } from "@/lib/conversation/engine";
import { interpretWithRules } from "@/lib/conversation/nlu-rules";
import { BUTTONS, initialState, type ConversationState, type GuestContext, type WeddingContext, type Decision } from "@/lib/conversation/types";

const wedding: WeddingContext = {
  couple: "נועה ואיתי",
  dateText: "יום חמישי, 10.6.2027",
  time: "19:30",
  venueName: "גני האירועים",
  venueAddress: "רחוב הדוגמה 1, תל אביב",
  mapsLink: "https://waze.com/ul?q=example",
  deadlineText: "1.6.2027",
  childrenInvited: true,
};

/** Drives a conversation through rules-NLU + engine, applying guest updates like the real processor. */
function chat(opts: { wedding?: Partial<WeddingContext>; guest?: Partial<GuestContext>; state?: ConversationState } = {}) {
  const w = { ...wedding, ...opts.wedding };
  const guest: GuestContext = { firstName: "דנה", rsvpStatus: "PENDING", adults: null, children: null, maxGuests: null, ...opts.guest };
  let state: ConversationState = opts.state ?? initialState();
  const log: Decision[] = [];
  const send = (msg: string | { button: string }) => {
    const input: EngineInput =
      typeof msg === "string" ? { type: "text", interpretation: interpretWithRules(msg) } : { type: "button", buttonId: msg.button };
    const d = decide(state, guest, w, input);
    state = d.state;
    if (d.guestUpdate.rsvpStatus) guest.rsvpStatus = d.guestUpdate.rsvpStatus;
    if ("adults" in d.guestUpdate) guest.adults = d.guestUpdate.adults ?? null;
    if ("children" in d.guestUpdate) guest.children = d.guestUpdate.children ?? null;
    log.push(d);
    return d;
  };
  return { send, guest, get state() { return state; }, log };
}

const text = (d: Decision) => d.replies.map((r) => r.text).join("\n");

describe("conversation engine – happy paths", () => {
  it("button yes → adults → children → confirm", () => {
    const c = chat();
    expect(text(c.send({ button: BUTTONS.RSVP_YES }))).toContain("כמה מבוגרים");
    expect(text(c.send("אני ואשתי"))).toContain("ילדים");
    const s = c.send("שני ילדים");
    expect(text(s)).toContain("2 מבוגרים ו-2 ילדים – סה״כ 4");
    expect(c.guest.rsvpStatus).toBe("PENDING"); // not confirmed until the guest approves
    const done = c.send({ button: BUTTONS.CONFIRM_YES });
    expect(done.event).toBe("rsvp.confirmed");
    expect(done.guestUpdate).toMatchObject({ rsvpStatus: "CONFIRMED", adults: 2, children: 2, totalAttendees: 4 });
  });

  it("'מגיע לבד' goes straight to summary", () => {
    const c = chat();
    const d = c.send("מגיע לבד");
    expect(c.state.stage).toBe("awaiting_confirmation");
    expect(text(d)).toContain("מבוגר אחד – סה״כ 1");
    expect(c.send("כן").guestUpdate).toMatchObject({ rsvpStatus: "CONFIRMED", adults: 1, children: 0 });
  });

  it("'מגיעים זוג פלוס שני ילדים' → summary 2+2", () => {
    const c = chat();
    c.send("מגיעים זוג פלוס שני ילדים");
    expect(c.state.pending).toEqual({ adults: 2, children: 2, total: 4 });
    expect(c.send("נכון").event).toBe("rsvp.confirmed");
  });

  it("'אנחנו ארבעה' asks for the breakdown instead of guessing", () => {
    const c = chat();
    const d = c.send("אנחנו ארבעה");
    expect(c.state.stage).toBe("awaiting_breakdown");
    expect(text(d)).toContain("מתוך 4, כמה מבוגרים");
    const s = c.send("2");
    expect(c.state.pending).toEqual({ adults: 2, children: 2, total: 4 });
    expect(text(s)).toContain("סה״כ 4");
  });

  it("total without breakdown when children are not invited → adults = total", () => {
    const c = chat({ wedding: { childrenInvited: false } });
    c.send("אנחנו ארבעה");
    expect(c.state.stage).toBe("awaiting_confirmation");
    expect(c.state.pending).toEqual({ adults: 4, children: 0, total: 4 });
  });

  it("children mentioned at an adults-only event are flagged", () => {
    const c = chat({ wedding: { childrenInvited: false } });
    const d = c.send("זוג ושני ילדים");
    expect(d.attention).toBeTruthy();
    expect(c.state.pending).toEqual({ adults: 2, children: 0, total: 2 });
  });

  it("'כן' to the children question asks how many", () => {
    const c = chat();
    c.send({ button: BUTTONS.RSVP_YES });
    c.send("2");
    expect(text(c.send("כן"))).toContain("כמה ילדים");
    c.send("3");
    expect(c.state.pending).toEqual({ adults: 2, children: 3, total: 5 });
  });

  it("'לא' to the children question means zero children", () => {
    const c = chat();
    c.send({ button: BUTTONS.RSVP_YES });
    c.send("2");
    c.send("לא");
    expect(c.state.pending).toEqual({ adults: 2, children: 0, total: 2 });
  });
});

describe("conversation engine – declines, undecided, changes", () => {
  it("decline via text", () => {
    const c = chat();
    const d = c.send("בסוף לא נוכל להגיע");
    expect(d.guestUpdate).toMatchObject({ rsvpStatus: "DECLINED", totalAttendees: 0 });
    expect(c.state.stage).toBe("declined");
  });

  it("undecided keeps the guest in the reminder pool", () => {
    const c = chat();
    const d = c.send("עדיין לא יודע");
    expect(d.guestUpdate.rsvpStatus).toBe("UNDECIDED");
    expect(text(d)).toContain("1.6.2027");
  });

  it("confirmed guest changes from three to two – old numbers kept until re-confirmed", () => {
    const c = chat();
    c.send("שלושה מבוגרים");
    c.send("בלי ילדים");
    c.send("כן");
    expect(c.guest).toMatchObject({ rsvpStatus: "CONFIRMED", adults: 3, children: 0 });

    const d = c.send("תשנה אותנו משלושה לשניים");
    expect(c.state.stage).toBe("awaiting_breakdown");
    expect(d.guestUpdate).toEqual({}); // still confirmed with 3 until the change is confirmed
    c.send("2");
    expect(c.state.pending).toEqual({ adults: 2, children: 0, total: 2 });
    const done = c.send({ button: BUTTONS.CONFIRM_YES });
    expect(done.event).toBe("rsvp.updated");
    expect(done.guestUpdate).toMatchObject({ adults: 2, children: 0, totalAttendees: 2 });
  });

  it("confirmed guest cancels later", () => {
    const c = chat();
    c.send("מגיע לבד");
    c.send("כן");
    const d = c.send("בסוף לא נוכל להגיע");
    expect(d.event).toBe("rsvp.cancelled");
    expect(d.guestUpdate.rsvpStatus).toBe("DECLINED");
  });

  it("declined guest changes their mind", () => {
    const c = chat();
    c.send({ button: BUTTONS.RSVP_NO });
    c.send("בעצם נגיע, אני ובעלי בלי ילדים");
    expect(c.state.stage).toBe("awaiting_confirmation");
    expect(c.state.pending).toEqual({ adults: 2, children: 0, total: 2 });
  });

  it("'צריך לתקן' button on the summary restarts the count", () => {
    const c = chat();
    c.send("זוג ושני ילדים");
    const d = c.send({ button: BUTTONS.CONFIRM_EDIT });
    expect(c.state.stage).toBe("awaiting_adults");
    expect(text(d)).toContain("כמה מבוגרים");
  });

  it("correction during summary merges with pending numbers", () => {
    const c = chat();
    c.send("זוג ושני ילדים");
    c.send("בעצם רק ילד אחד");
    expect(c.state.pending).toEqual({ adults: 2, children: 1, total: 3 });
  });
});

describe("conversation engine – guard rails", () => {
  it("asks a short clarification, then escalates to a human", () => {
    const c = chat();
    c.send({ button: BUTTONS.RSVP_YES });
    const first = c.send("בננה");
    expect(text(first)).toContain("לא הבנתי");
    c.send("בננה");
    const third = c.send("בננה");
    expect(third.event).toBe("flow.escalated");
    expect(third.attention).toBeTruthy();
    const fourth = c.send("בננה");
    expect(fourth.replies).toHaveLength(0); // no more automated replies after escalation
  });

  it("respects maxGuests", () => {
    const c = chat({ guest: { maxGuests: 2 } });
    const d = c.send("זוג ושני ילדים");
    expect(d.event).toBe("flow.over_max");
    expect(d.attention).toContain("4");
    expect(c.state.stage).toBe("awaiting_adults");
  });

  it("rejects a stated total above maxGuests before asking for a breakdown", () => {
    const c = chat({ guest: { maxGuests: 2 } });
    const d = c.send("אנחנו שלושה");
    expect(d.event).toBe("flow.over_max");
    expect(c.state.stage).toBe("awaiting_adults");
  });

  it("rejects unreasonable totals", () => {
    const c = chat();
    const d = c.send("אנחנו 50");
    expect(d.event).toBe("flow.too_many");
  });

  it("opt-out stops everything", () => {
    const c = chat();
    const d = c.send("תסירו אותי מהרשימה");
    expect(d.guestUpdate.consentStatus).toBe("OPTED_OUT");
    expect(c.send("מגיע לבד").replies).toHaveLength(0);
  });

  it("stale confirmation button does not confirm", () => {
    const c = chat();
    const d = c.send({ button: BUTTONS.CONFIRM_YES });
    expect(d.event).toBe("button.stale");
    expect(d.guestUpdate).toEqual({});
  });

  it("sum mismatch asks again", () => {
    const c = chat();
    const d = c.send("אנחנו 5, 2 מבוגרים ו-2 ילדים");
    expect(d.event).toBe("flow.mismatch");
  });

  it("asking for details answers and repeats the pending question", () => {
    const c = chat();
    c.send({ button: BUTTONS.RSVP_YES });
    const d = c.send("איפה האולם?");
    expect(text(d)).toContain("רחוב הדוגמה");
    expect(text(d)).toContain("כמה מבוגרים");
  });

  it("thanks after confirming gets no reply (avoids loops)", () => {
    const c = chat();
    c.send("מגיע לבד");
    c.send("כן");
    expect(c.send("תודה רבה!").replies).toHaveLength(0);
  });

  it("unrelated question after confirming is forwarded once", () => {
    const c = chat();
    c.send("מגיע לבד");
    c.send("כן");
    const a = c.send("אפשר להביא את הכלב?");
    expect(a.attention).toBeTruthy();
    expect(a.replies).toHaveLength(1);
    expect(c.send("ויש אוכל טבעוני?").replies).toHaveLength(0);
  });

  it("decide() is pure – it does not mutate the given state", () => {
    const s = initialState();
    const snapshot = structuredClone(s);
    decide(s, { firstName: "x", rsvpStatus: "PENDING", adults: null, children: null, maxGuests: null }, wedding, {
      type: "text",
      interpretation: interpretWithRules("מגיע לבד"),
    });
    expect(s).toEqual(snapshot);
  });
});
