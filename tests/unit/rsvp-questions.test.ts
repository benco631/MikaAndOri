/**
 * Countdown, the real wedding details, and the questionnaire rules shared by browser and server.
 */
import { describe, it, expect } from "vitest";
import { countdownParts, msToNextTick } from "@/lib/rsvp/countdown";
import { zonedToUtc, buildIcs, googleCalendarUrl, navigationLinks, weddingStart } from "@/lib/rsvp/time";
import { coupleNames, formatHebrewDate, type Settings } from "@/lib/settings";
import { WEDDING_DETAILS, WEDDING_DISPLAY_NAME } from "@/lib/wedding-details";
import { buildLinkPayload } from "@/lib/invitations";
import { requirementStats } from "@/lib/stats";
import { dietSummary, extrasErrors, fitMeals, mealMax, toggleDiet, validateExtras, DIET_LABEL, ExtrasError, MAX_ADULTS, MAX_CHILDREN, MAX_PARTY, type QuestionConfig } from "@/lib/rsvp/questions";

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe("countdown", () => {
  const target = Date.UTC(2027, 6, 28, 21, 0, 0); // 29.7.2027 00:00 Israel (IDT, UTC+3)

  it("splits the remaining time exactly", () => {
    const now = target - (3 * DAY + 4 * HOUR + 5 * MIN + 6 * SEC);
    expect(countdownParts(target, now)).toEqual({ days: 3, hours: 4, minutes: 5, seconds: 6, started: false });
  });

  it("rounds partial seconds up, so 00:00:00 appears exactly at the start", () => {
    expect(countdownParts(target, target - 1)).toMatchObject({ days: 0, hours: 0, minutes: 0, seconds: 1 });
    expect(countdownParts(target, target - 999)).toMatchObject({ seconds: 1 });
    expect(countdownParts(target, target - 1001)).toMatchObject({ seconds: 2 });
    expect(countdownParts(target, target - DAY)).toMatchObject({ days: 1, hours: 0, minutes: 0, seconds: 0 });
  });

  it("never goes negative once the wedding begins", () => {
    for (const late of [0, 1, SEC, DAY, 400 * DAY]) {
      expect(countdownParts(target, target + late)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 0, started: true });
    }
  });

  it("a refresh (any moment) gives the same values as continuous ticking", () => {
    let prev = countdownParts(target, target - 2 * DAY);
    for (let t = target - 2 * DAY + SEC; t <= target - 2 * DAY + 90 * SEC; t += SEC) {
      const cur = countdownParts(target, t);
      const total = (p: typeof cur) => p.days * 86400 + p.hours * 3600 + p.minutes * 60 + p.seconds;
      expect(total(prev) - total(cur)).toBe(1);
      prev = cur;
    }
  });

  it("ticks are aligned to whole seconds", () => {
    expect(msToNextTick(target, target - 10 * SEC - 300)).toBe(305);
    expect(msToNextTick(target, target - 10 * SEC)).toBe(1000);
    expect(msToNextTick(target, target - 10 * SEC - 2)).toBe(20);
  });

  it("the target is the wedding start in Asia/Jerusalem, DST-aware", () => {
    // Summer (IDT, UTC+3)
    expect(weddingStart({ weddingDate: "2027-07-29", weddingTime: "" })!.toISOString()).toBe("2027-07-28T21:00:00.000Z");
    expect(weddingStart({ weddingDate: "2027-07-29", weddingTime: "19:00" })!.toISOString()).toBe("2027-07-29T16:00:00.000Z");
    // Winter (IST, UTC+2)
    expect(zonedToUtc("2027-01-14", "19:00", "Asia/Jerusalem")!.toISOString()).toBe("2027-01-14T17:00:00.000Z");
    // Independent of the device/server timezone used to display it
    expect(zonedToUtc("2027-07-29", "19:00", "Asia/Jerusalem")!.getTime()).toBe(Date.UTC(2027, 6, 29, 16));
  });
});

describe("the real wedding details", () => {
  const s = {
    ...WEDDING_DETAILS,
    weddingTime: "",
    venueAddress: "",
    mapsLink: "",
    wazeLink: "",
    googleMapsLink: "",
    rsvpDeadline: "",
    invitationImageUrl: "",
    templateLanguage: "he",
    inviteTemplateName: "wedding_invitation",
    reminderTemplateName: "wedding_reminder",
    saveTheDateTemplateName: "wedding_save_the_date",
    finalTemplateName: "wedding_final_confirmation",
    templateLinkInBody: true,
    templateUrlButton: true,
    guestFlow: "website",
  } as unknown as Settings;

  it("names, display name, date and venue", () => {
    expect(WEDDING_DETAILS).toEqual({ brideName: "מיקה", groomName: "אורי", weddingDate: "2027-07-29", venueName: "גן הפקאן" });
    expect(coupleNames(WEDDING_DETAILS)).toBe("מיקה ואורי");
    expect(WEDDING_DISPLAY_NAME).toBe(coupleNames(WEDDING_DETAILS));
    expect(formatHebrewDate(WEDDING_DETAILS.weddingDate)).toBe("יום חמישי, 29.7.2027");
  });

  it("no time or address is invented", () => {
    expect(WEDDING_DETAILS).not.toHaveProperty("weddingTime");
    expect(WEDDING_DETAILS).not.toHaveProperty("venueAddress");
  });

  it("calendar: all-day event on 29.7.2027 at גן הפקאן until a time is set", () => {
    const ics = buildIcs(s, "x")!;
    expect(ics).toContain("DTSTART;VALUE=DATE:20270729");
    expect(ics).toContain("DTEND;VALUE=DATE:20270730");
    expect(ics).toContain("SUMMARY:החתונה של מיקה ואורי");
    expect(ics).toContain("LOCATION:גן הפקאן");
    const timed = buildIcs({ ...s, weddingTime: "19:00" }, "x")!;
    expect(timed).toContain("DTSTART:20270729T160000Z");
    expect(new URL(googleCalendarUrl(s)!).searchParams.get("text")).toBe("החתונה של מיקה ואורי");
  });

  it("navigation searches for the venue by name", () => {
    const nav = navigationLinks(s);
    expect(decodeURIComponent(nav.waze!)).toContain("גן הפקאן");
    expect(decodeURIComponent(nav.google!)).toContain("גן הפקאן");
  });

  it("invitation messages carry the couple and the date", () => {
    const p = buildLinkPayload("INVITATION", { fullName: "דנה כהן", rsvpToken: "a".repeat(43) }, s);
    if (p.type !== "template") throw new Error("template expected");
    expect(p.bodyParams[1]).toBe("מיקה ואורי");
    expect(p.bodyParams[2]).toBe("יום חמישי, 29.7.2027");
    expect(p.rendered).toContain("מיקה ואורי");
  });
});

describe("questionnaire rules", () => {
  const cfg: QuestionConfig = { askDietary: true, dietaryRequired: false, askTransport: true, transportRequired: true };
  const code = (fn: () => unknown) => {
    try {
      fn();
      return "ok";
    } catch (e) {
      return e instanceof ExtrasError ? `${e.code}@${e.field}` : String(e);
    }
  };

  it("'none' is exclusive when toggling", () => {
    expect(toggleDiet([], "vegan")).toEqual(["vegan"]);
    expect(toggleDiet(["vegan", "allergy"], "none")).toEqual(["none"]);
    expect(toggleDiet(["none"], "vegetarian")).toEqual(["vegetarian"]);
    expect(toggleDiet(["vegan", "vegetarian"], "vegan")).toEqual(["vegetarian"]);
  });

  it("server rejects 'none' together with other options and unknown options", () => {
    expect(code(() => validateExtras({ dietChoices: ["none", "vegan"], veganMeals: 1, needsTransport: false }, cfg, 2))).toBe("diet_none_exclusive@diet");
    expect(code(() => validateExtras({ dietChoices: ["keto"], needsTransport: false }, cfg, 2))).toBe("diet_invalid@diet");
  });

  it("allergy needs details (whitespace is not enough)", () => {
    expect(code(() => validateExtras({ dietChoices: ["allergy"], needsTransport: false }, cfg, 2))).toBe("allergy_required@allergy");
    expect(code(() => validateExtras({ dietChoices: ["allergy"], allergyDetails: "   ", needsTransport: false }, cfg, 2))).toBe("allergy_required@allergy");
    const ok = validateExtras({ dietChoices: ["allergy"], allergyDetails: "  בוטנים\n ושומשום ", needsTransport: false }, cfg, 2);
    expect(ok.diet).toEqual({ dietChoices: ["allergy"], veganMeals: null, vegetarianMeals: null, kidsMeals: null, allergyDetails: "בוטנים ושומשום" });
  });

  it("vegan / vegetarian meal counts between 1 and the party size", () => {
    expect(code(() => validateExtras({ dietChoices: ["vegan"], needsTransport: false }, cfg, 3))).toBe("veganMeals_invalid@veganMeals");
    expect(code(() => validateExtras({ dietChoices: ["vegan"], veganMeals: 4, needsTransport: false }, cfg, 3))).toBe("veganMeals_invalid@veganMeals");
    expect(code(() => validateExtras({ dietChoices: ["vegan", "vegetarian"], veganMeals: 2, vegetarianMeals: 2, needsTransport: false }, cfg, 3))).toBe("meals_over_total@vegetarianMeals");
    const ok = validateExtras({ dietChoices: ["vegetarian", "vegan"], veganMeals: 1, vegetarianMeals: 2, allergyDetails: "ignored", needsTransport: false }, cfg, 3);
    expect(ok.diet).toEqual({ dietChoices: ["vegan", "vegetarian"], veganMeals: 1, vegetarianMeals: 2, kidsMeals: null, allergyDetails: null });
  });

  it("children's meals: 1 up to the number of children, and only when children come", () => {
    // party of 4: 3 adults + 1 child
    expect(code(() => validateExtras({ dietChoices: ["kids"], kidsMeals: 1, needsTransport: false }, cfg, 3, 0))).toBe("kidsMeals_no_children@kidsMeals");
    expect(code(() => validateExtras({ dietChoices: ["kids"], needsTransport: false }, cfg, 4, 1))).toBe("kidsMeals_invalid@kidsMeals");
    expect(code(() => validateExtras({ dietChoices: ["kids"], kidsMeals: 2, needsTransport: false }, cfg, 4, 1))).toBe("kidsMeals_invalid@kidsMeals");
    const ok = validateExtras({ dietChoices: ["kids", "vegan"], kidsMeals: 1, veganMeals: 3, needsTransport: false }, cfg, 4, 1);
    expect(ok.diet).toEqual({ dietChoices: ["vegan", "kids"], veganMeals: 3, vegetarianMeals: null, kidsMeals: 1, allergyDetails: null });
    // All special meals together never exceed the party
    expect(code(() => validateExtras({ dietChoices: ["vegan", "vegetarian", "kids"], veganMeals: 2, vegetarianMeals: 1, kidsMeals: 2, needsTransport: false }, cfg, 4, 2))).toBe("meals_over_total@kidsMeals");
    expect(DIET_LABEL.kids).toBe("מנת ילדים (גילאי 3–10)");
  });

  it("counter limits: 10 adults, 10 children, 20 together; meals within the party", () => {
    expect([MAX_ADULTS, MAX_CHILDREN, MAX_PARTY]).toEqual([10, 10, 20]);
    expect(mealMax("veganMeals", {}, 20, 10)).toBe(20);
    expect(mealMax("kidsMeals", { veganMeals: 5 }, 20, 10)).toBe(10);
    expect(mealMax("kidsMeals", { veganMeals: 15 }, 20, 10)).toBe(5);
    expect(mealMax("veganMeals", { vegetarianMeals: 1 }, 4, 0)).toBe(3);
    expect(mealMax("kidsMeals", { veganMeals: 1 }, 5, 2)).toBe(2);
    expect(mealMax("kidsMeals", { veganMeals: 4 }, 5, 2)).toBe(1); // never below 1 while selected
    // A smaller party shrinks the counters, children's meals first
    expect(fitMeals({ veganMeals: 3, vegetarianMeals: 2, kidsMeals: 2 }, 4, 1)).toEqual({ veganMeals: 3, vegetarianMeals: 1, kidsMeals: 1 });
    expect(fitMeals({ veganMeals: 1, vegetarianMeals: null, kidsMeals: null }, 1, 0)).toEqual({ veganMeals: 1, vegetarianMeals: null, kidsMeals: null });
  });

  it("dietary question can be optional or mandatory", () => {
    expect(validateExtras({ needsTransport: false }, cfg, 2).diet).toEqual({ dietChoices: [], veganMeals: null, vegetarianMeals: null, kidsMeals: null, allergyDetails: null });
    expect(code(() => validateExtras({ needsTransport: false }, { ...cfg, dietaryRequired: true }, 2))).toBe("diet_required@diet");
    expect(validateExtras({ dietChoices: ["none"], needsTransport: false }, { ...cfg, dietaryRequired: true }, 2).diet?.dietChoices).toEqual(["none"]);
  });

  it("transport: answer required (when mandatory), pickup required for 'yes'", () => {
    expect(code(() => validateExtras({}, cfg, 2))).toBe("transport_required@transport");
    expect(validateExtras({}, { ...cfg, transportRequired: false }, 2).transport).toEqual({ needsTransport: null, transportPickup: null });
    expect(code(() => validateExtras({ needsTransport: true }, cfg, 2))).toBe("pickup_required@pickup");
    expect(code(() => validateExtras({ needsTransport: true, transportPickup: " " }, cfg, 2))).toBe("pickup_required@pickup");
    expect(validateExtras({ needsTransport: true, transportPickup: "תחנה מרכזית חיפה" }, cfg, 2).transport).toEqual({ needsTransport: true, transportPickup: "תחנה מרכזית חיפה" });
    expect(validateExtras({ needsTransport: false, transportPickup: "ignored" }, cfg, 2).transport).toEqual({ needsTransport: false, transportPickup: null });
  });

  it("questions turned off are not validated or stored", () => {
    const off = { askDietary: false, dietaryRequired: true, askTransport: false, transportRequired: true };
    expect(validateExtras({ dietChoices: ["allergy"], needsTransport: true }, off, 2)).toEqual({ diet: null, transport: null });
  });

  it("the form shows every question's problem at once", () => {
    expect(extrasErrors({ dietChoices: ["allergy"], needsTransport: true }, cfg, 2)).toEqual({
      allergy: expect.any(String),
      pickup: expect.any(String),
    });
    expect(extrasErrors({ dietChoices: ["none"], needsTransport: false }, cfg, 2)).toEqual({});
  });

  it("summaries", () => {
    expect(dietSummary({ dietChoices: ["vegan", "allergy"], veganMeals: 2, vegetarianMeals: null, allergyDetails: "בוטנים" })).toBe("טבעוני (2 מנות) · אלרגיה: בוטנים");
    expect(dietSummary({ dietChoices: ["none"], veganMeals: null, vegetarianMeals: null, allergyDetails: null })).toBe("ללא דרישות מיוחדות");
    expect(dietSummary({ dietChoices: ["vegetarian", "kids"], veganMeals: null, vegetarianMeals: 1, kidsMeals: 2, allergyDetails: null })).toBe("צמחוני (1 מנה) · מנות ילדים (2 מנות)");
  });
});

describe("catering and transport statistics", () => {
  const g = (o: Partial<Parameters<typeof requirementStats>[0][number]>) => ({
    totalAttendees: 2,
    dietChoices: [],
    veganMeals: null,
    vegetarianMeals: null,
    allergyDetails: null,
    needsTransport: null,
    transportPickup: null,
    ...o,
  });
  it("sums meals, allergies and groups pickup locations", () => {
    const r = requirementStats([
      g({ dietChoices: ["vegan"], veganMeals: 2, needsTransport: true, transportPickup: "חיפה" }),
      g({ dietChoices: ["vegan", "vegetarian"], veganMeals: 1, vegetarianMeals: 1, totalAttendees: 3, needsTransport: true, transportPickup: " חיפה " }),
      g({ dietChoices: ["allergy"], allergyDetails: "בוטנים", needsTransport: true, transportPickup: "תל אביב", totalAttendees: 1 }),
      g({ dietChoices: ["none"], needsTransport: false }),
      // stale meal count without the option selected is ignored
      g({ dietChoices: [], veganMeals: 5 }),
      g({ dietChoices: ["kids"], kidsMeals: 2, totalAttendees: 4 }),
    ]);
    expect(r).toMatchObject({ veganMeals: 3, vegetarianMeals: 1, kidsMeals: 2, kidsMealGuests: 1, veganGuests: 2, vegetarianGuests: 1, allergyGuests: 1, allergies: ["בוטנים"], transportGuests: 3, transportPeople: 6, noTransport: 1, noSpecialDiet: 1 });
    expect(r.pickupLocations).toEqual([
      { location: "חיפה", guests: 2, people: 5 },
      { location: "תל אביב", guests: 1, people: 1 },
    ]);
  });
});
