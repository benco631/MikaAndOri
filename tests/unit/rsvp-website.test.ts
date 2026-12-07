/**
 * Pure logic of the RSVP website: tokens, wedding-local time, calendar files,
 * navigation links, count validation and the link-based WhatsApp templates.
 */
import { describe, it, expect } from "vitest";
import { TOKEN_RE, generateToken, isWellFormedToken } from "@/lib/rsvp/links";
import { zonedToUtc, rsvpDeadlinePassed, weddingIsOver, buildIcs, googleCalendarUrl, navigationLinks } from "@/lib/rsvp/time";
import { validateCounts, closedReason, partyLimit, RsvpError, RsvpInputSchema, DEFAULT_MAX_PARTY } from "@/lib/rsvp/service";
import { buildLinkPayload, buildPayload, templateBodyText } from "@/lib/invitations";
import { buildCloudRequestBody } from "@/lib/whatsapp/cloud";
import { isStale } from "@/lib/whatsapp/outbound";
import { dueRuleIndex } from "@/lib/reminders";
import type { Settings } from "@/lib/settings";

const S = {
  brideName: "נועה",
  groomName: "איתי",
  weddingDate: "2027-06-10",
  weddingTime: "19:30",
  venueName: "גני האירועים",
  venueAddress: "רחוב הדוגמה 1, תל אביב",
  mapsLink: "",
  wazeLink: "",
  googleMapsLink: "",
  rsvpDeadline: "2027-06-01",
  childrenInvited: true,
  publicRsvpEnabled: true,
  invitationImageUrl: "/uploads/inv.jpg",
  templateLanguage: "he",
  inviteTemplateName: "wedding_invitation",
  reminderTemplateName: "wedding_reminder",
  saveTheDateTemplateName: "wedding_save_the_date",
  finalTemplateName: "wedding_final_confirmation",
  templateLinkInBody: true,
  templateUrlButton: true,
  guestFlow: "website",
  customInviteMessage: "",
  reminderSchedule: [],
} as unknown as Settings;

const TOKEN = "a".repeat(20) + "B_-" + "9".repeat(20);

describe("personal link tokens", () => {
  it("generated tokens are 43 url-safe chars, unique and well-formed", () => {
    const set = new Set(Array.from({ length: 500 }, generateToken));
    expect(set.size).toBe(500);
    for (const t of set) {
      expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(isWellFormedToken(t)).toBe(true);
    }
  });

  it("rejects malformed tokens before any lookup", () => {
    for (const bad of ["", "short", "a".repeat(31), "a".repeat(65), "../../etc/passwd" + "a".repeat(30), "a".repeat(40) + "%20", "a".repeat(40) + "'", null, undefined]) {
      expect(isWellFormedToken(bad as string)).toBe(false);
    }
    expect(TOKEN_RE.test("f".repeat(64))).toBe(true); // database-generated form
  });
});

describe("wedding-local time", () => {
  it("converts Israel local time to UTC across DST", () => {
    expect(zonedToUtc("2027-06-10", "19:30")!.toISOString()).toBe("2027-06-10T16:30:00.000Z"); // IDT +3
    expect(zonedToUtc("2027-01-10", "19:30")!.toISOString()).toBe("2027-01-10T17:30:00.000Z"); // IST +2
    expect(zonedToUtc("bad", "19:30")).toBeNull();
  });

  it("the deadline closes at the end of the deadline day (local time)", () => {
    expect(rsvpDeadlinePassed("2027-06-01", new Date("2027-06-01T20:59:00Z"))).toBe(false); // 23:59 local
    expect(rsvpDeadlinePassed("2027-06-01", new Date("2027-06-01T21:01:00Z"))).toBe(true);
    expect(rsvpDeadlinePassed("", new Date())).toBe(false);
  });

  it("the wedding is over only after the wedding day", () => {
    expect(weddingIsOver("2027-06-10", new Date("2027-06-10T20:00:00Z"))).toBe(false);
    expect(weddingIsOver("2027-06-10", new Date("2027-06-11T06:00:00Z"))).toBe(true);
    expect(weddingIsOver("", new Date())).toBe(false);
  });
});

describe("calendar and navigation", () => {
  it("builds a valid, escaped and folded ICS file", () => {
    const ics = buildIcs(S, "seed", new Date("2027-01-01T00:00:00Z"))!;
    expect(ics).toContain("BEGIN:VCALENDAR\r\n");
    expect(ics).toContain("DTSTART:20270610T163000Z");
    expect(ics).toContain("DTEND:20270610T213000Z");
    expect(ics).toContain("LOCATION:גני האירועים\\, רחוב הדוגמה 1\\, תל אביב");
    for (const line of ics.split("\r\n")) expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
  });

  it("all-day event when no time is set; nothing without a date", () => {
    const ics = buildIcs({ ...S, weddingTime: "" }, "x")!;
    expect(ics).toContain("DTSTART;VALUE=DATE:20270610");
    expect(ics).toContain("DTEND;VALUE=DATE:20270611");
    expect(buildIcs({ ...S, weddingDate: "" }, "x")).toBeNull();
    expect(googleCalendarUrl({ ...S, weddingDate: "" })).toBeNull();
  });

  it("google calendar link carries title, dates and location", () => {
    const u = new URL(googleCalendarUrl(S)!);
    expect(u.searchParams.get("dates")).toBe("20270610T163000Z/20270610T213000Z");
    expect(u.searchParams.get("text")).toContain("נועה");
    expect(u.searchParams.get("location")).toContain("תל אביב");
  });

  it("navigation: explicit links win, then the legacy link, then an address search", () => {
    expect(navigationLinks({ ...S, wazeLink: "https://waze.com/ul/x", googleMapsLink: "https://maps.app.goo.gl/y" })).toEqual({
      waze: "https://waze.com/ul/x",
      google: "https://maps.app.goo.gl/y",
    });
    const legacy = navigationLinks({ ...S, mapsLink: "https://waze.com/ul?q=legacy" });
    expect(legacy.waze).toBe("https://waze.com/ul?q=legacy");
    expect(legacy.google).toContain("google.com/maps/search");
    expect(navigationLinks({ ...S, venueName: "", venueAddress: "" })).toEqual({ waze: null, google: null });
  });
});

describe("RSVP count validation", () => {
  const guest = { maxGuests: 4 };
  const v = (input: Parameters<typeof validateCounts>[0], phase: "RSVP" | "SAVE_THE_DATE" = "RSVP", s = S) => validateCounts(input, guest, s, phase);
  const code = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      return (e as RsvpError).code;
    }
    return "ok";
  };

  it("declined is always 0/0 and undecided has no numbers", () => {
    expect(v({ status: "DECLINED", adults: 5, children: 5 })).toEqual({ adults: 0, children: 0 });
    expect(v({ status: "UNDECIDED", adults: 2 })).toEqual({ adults: null, children: null });
  });

  it("confirmed needs at least one adult and respects the limit", () => {
    expect(v({ status: "CONFIRMED", adults: 2, children: 2 })).toEqual({ adults: 2, children: 2 });
    expect(v({ status: "CONFIRMED", adults: 1 })).toEqual({ adults: 1, children: 0 });
    expect(code(() => v({ status: "CONFIRMED", adults: 0, children: 2 }))).toBe("need_adult");
    expect(code(() => v({ status: "CONFIRMED", adults: 3, children: 2 }))).toBe("over_limit");
    expect(code(() => v({ status: "CONFIRMED", adults: 1, children: 1 }, "RSVP", { ...S, childrenInvited: false }))).toBe("adults_only");
  });

  it("Save the Date: the number estimate is optional", () => {
    expect(v({ status: "CONFIRMED", adults: null }, "SAVE_THE_DATE")).toEqual({ adults: null, children: null });
    expect(code(() => v({ status: "CONFIRMED", adults: null }))).toBe("need_adult");
  });

  it("no individual limit falls back to the default", () => {
    expect(partyLimit({ maxGuests: null })).toBe(DEFAULT_MAX_PARTY);
    expect(partyLimit({ maxGuests: 0 })).toBe(DEFAULT_MAX_PARTY);
  });

  it("schema rejects bad input and strips control characters", () => {
    expect(RsvpInputSchema.safeParse({ status: "MAYBE" }).success).toBe(false);
    expect(RsvpInputSchema.safeParse({ status: "CONFIRMED", adults: -1 }).success).toBe(false);
    expect(RsvpInputSchema.safeParse({ status: "CONFIRMED", adults: 1.5 }).success).toBe(false);
    expect(RsvpInputSchema.safeParse({ status: "CONFIRMED", submissionId: "<script>" }).success).toBe(false);
    const ok = RsvpInputSchema.parse({ status: "CONFIRMED", adults: 1, message: "  שלום\u0000\u0007 עולם  " });
    expect(ok.message).toBe("שלום עולם");
  });

  it("closed reasons: disabled, wedding over, deadline (final phase only)", () => {
    const before = new Date("2027-05-01T10:00:00Z");
    const afterDeadline = new Date("2027-06-05T10:00:00Z");
    const afterWedding = new Date("2027-06-12T10:00:00Z");
    expect(closedReason(S, "RSVP", before)).toBeNull();
    expect(closedReason({ ...S, publicRsvpEnabled: false }, "RSVP", before)).toBe("disabled");
    expect(closedReason(S, "RSVP", afterDeadline)).toBe("deadline");
    expect(closedReason(S, "SAVE_THE_DATE", afterDeadline)).toBeNull();
    expect(closedReason(S, "RSVP", afterWedding)).toBe("over");
  });
});

describe("link-based WhatsApp templates", () => {
  const guest = { fullName: "דנה כהן", rsvpToken: TOKEN };

  it("invitation: image header, personal params, link in body and URL button", () => {
    const p = buildLinkPayload("INVITATION", guest, S);
    if (p.type !== "template") throw new Error("expected template");
    expect(p.name).toBe("wedding_invitation");
    expect(p.headerImageUrl).toBe("http://localhost:3000/uploads/inv.jpg");
    expect(p.bodyParams[0]).toBe("דנה");
    expect(p.bodyParams[1]).toContain("נועה");
    expect(p.bodyParams[2]).toContain("19:30");
    expect(p.bodyParams[3]).toBe(`http://localhost:3000/rsvp/${TOKEN}`);
    expect(p.urlButtons).toEqual([{ index: 0, text: TOKEN }]);
    expect(p.rendered).toContain(`/rsvp/${TOKEN}`);
  });

  it("each kind uses its own template; reminder carries the deadline", () => {
    expect((buildLinkPayload("SAVE_THE_DATE", guest, S) as { name: string }).name).toBe("wedding_save_the_date");
    expect((buildLinkPayload("FINAL_CONFIRMATION", guest, S) as { name: string }).name).toBe("wedding_final_confirmation");
    const r = buildLinkPayload("REMINDER", guest, S);
    if (r.type !== "template") throw new Error("expected template");
    expect(r.name).toBe("wedding_reminder");
    expect(r.headerImageUrl).toBeUndefined();
    expect(r.bodyParams[2]).toContain("1.6"); // deadline 2027-06-01
  });

  it("link in body / URL button can be switched off independently", () => {
    const p = buildLinkPayload("INVITATION", guest, { ...S, templateLinkInBody: false, templateUrlButton: true });
    if (p.type !== "template") throw new Error("expected template");
    expect(p.bodyParams).toHaveLength(3);
    expect(p.urlButtons).toHaveLength(1);
    expect(templateBodyText("INVITATION", false)).not.toContain("{{4}}");
    const q = buildLinkPayload("INVITATION", guest, { ...S, templateUrlButton: false });
    expect((q as { urlButtons?: unknown }).urlButtons).toBeUndefined();
  });

  it("legacy chatbot flow keeps the quick-reply invitation", () => {
    const p = buildPayload("INVITATION", guest, { ...S, guestFlow: "chatbot" });
    if (p.type !== "template") throw new Error("expected template");
    expect(p.buttonPayloads?.length).toBe(3);
    expect(p.urlButtons).toBeUndefined();
  });

  it("Cloud API body: dynamic URL button with only the token suffix", () => {
    const body = buildCloudRequestBody("+972501234567", buildLinkPayload("INVITATION", guest, S)) as {
      template: { components: { type: string; sub_type?: string; index?: string; parameters: { type: string; text?: string }[] }[] };
    };
    const btn = body.template.components.find((c) => c.type === "button")!;
    expect(btn).toEqual({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: TOKEN }] });
    expect(body.template.components.map((c) => c.type)).toEqual(["header", "body", "button"]);
  });
});

describe("stale messages and late reminders", () => {
  it("queued messages expire per source", () => {
    const now = new Date("2027-05-10T12:00:00Z");
    const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
    expect(isStale("REMINDER", hoursAgo(11), now)).toBe(false);
    expect(isStale("REMINDER", hoursAgo(13), now)).toBe(true);
    expect(isStale("AUTO", hoursAgo(7), now)).toBe(true);
    expect(isStale("INVITATION", hoursAgo(24 * 6), now)).toBe(false);
    expect(isStale("CAMPAIGN", hoursAgo(24 * 8), now)).toBe(true);
  });

  it("a reminder more than 48h late is dropped (resume after months)", () => {
    const s = { reminderSchedule: [{ kind: "after_invite" as const, days: 3 }], rsvpDeadline: "2027-12-01", weddingDate: "2027-12-10" };
    const g = { invitedAt: new Date("2027-05-01T10:00:00Z"), lastReminderAt: null, reminderCount: 0 };
    expect(dueRuleIndex(g, s, new Date("2027-05-05T10:00:00Z"))).toBe(0);
    expect(dueRuleIndex(g, s, new Date("2027-05-07T11:00:00Z"))).toBeNull();
    expect(dueRuleIndex(g, s, new Date("2027-09-01T10:00:00Z"))).toBeNull();
  });
});
