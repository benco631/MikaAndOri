/**
 * Questionnaire on the RSVP website: persistence, conditional mandatory fields (server side),
 * editing answers, admin filters, statistics and exports – plus the real wedding details.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { updateGuest } from "@/lib/guests/service";
import { prisma } from "@/lib/db";
import { submitRsvp, publicView, RsvpError } from "@/lib/rsvp/service";
import { getSettings } from "@/lib/settings";
import { computeStats } from "@/lib/stats";
import { listGuests } from "@/lib/guests/service";
import { guestsToCsv, guestsToXlsx } from "@/lib/guests/export";
import { buildIcs } from "@/lib/rsvp/time";
import { WEDDING_DETAILS } from "@/lib/wedding-details";
import { createGuest, resetDb } from "../helpers";

beforeEach(async () => {
  await resetDb();
  await prisma.weddingSettings.update({ where: { id: 1 }, data: { transportRequired: true } });
});

let n = 0;
async function guest(extra: Parameters<typeof createGuest>[0] = {}) {
  const g = await createGuest({ phone: `+97250${String(1000000 + ++n).slice(-7)}`, maxGuests: 6, ...extra });
  return g as typeof g & { rsvpToken: string };
}
const row = (id: string) => prisma.guest.findUniqueOrThrow({ where: { id } });
async function code(p: Promise<unknown>) {
  try {
    await p;
    return "ok";
  } catch (e) {
    if (e instanceof RsvpError) return e.code;
    throw e;
  }
}

describe("saving the questionnaire", () => {
  it("stores diet choices, meal counts, allergy and transport, on the guest and in history", async () => {
    const g = await guest();
    const r = await submitRsvp(g.rsvpToken, {
      status: "CONFIRMED",
      adults: 3,
      children: 1,
      dietChoices: ["vegan", "vegetarian", "allergy"],
      veganMeals: 1,
      vegetarianMeals: 2,
      allergyDetails: "אגוזים",
      needsTransport: true,
      transportPickup: "באר שבע",
    });
    expect(r.view.guest).toMatchObject({ dietChoices: ["vegan", "vegetarian", "allergy"], veganMeals: 1, vegetarianMeals: 2, allergyDetails: "אגוזים", needsTransport: true, transportPickup: "באר שבע" });
    expect(await row(g.id)).toMatchObject({ totalAttendees: 4, dietChoices: ["vegan", "vegetarian", "allergy"], veganMeals: 1, vegetarianMeals: 2, allergyDetails: "אגוזים", needsTransport: true, transportPickup: "באר שבע" });
    const h = await prisma.rsvpResponse.findFirstOrThrow({ where: { guestId: g.id } });
    expect(h).toMatchObject({ dietChoices: ["vegan", "vegetarian", "allergy"], veganMeals: 1, vegetarianMeals: 2, allergyDetails: "אגוזים", needsTransport: true, transportPickup: "באר שבע" });
  });

  it("children's meals are stored, and limited by the children coming", async () => {
    const g = await guest();
    const base = { status: "CONFIRMED", adults: 2, children: 2, needsTransport: false };
    expect(await code(submitRsvp(g.rsvpToken, { ...base, children: 0, dietChoices: ["kids"], kidsMeals: 1 }))).toBe("kidsMeals_no_children");
    expect(await code(submitRsvp(g.rsvpToken, { ...base, dietChoices: ["kids"], kidsMeals: 3 }))).toBe("kidsMeals_invalid");
    expect(await code(submitRsvp(g.rsvpToken, { ...base, dietChoices: ["vegan", "kids"], veganMeals: 3, kidsMeals: 2 }))).toBe("meals_over_total");
    const r = await submitRsvp(g.rsvpToken, { ...base, dietChoices: ["vegan", "kids"], veganMeals: 2, kidsMeals: 2 });
    expect(r.view.guest).toMatchObject({ dietChoices: ["vegan", "kids"], veganMeals: 2, kidsMeals: 2 });
    expect(await row(g.id)).toMatchObject({ kidsMeals: 2, veganMeals: 2, totalAttendees: 4 });
    expect(await prisma.rsvpResponse.findFirstOrThrow({ where: { guestId: g.id } })).toMatchObject({ kidsMeals: 2 });
    // Not coming clears it
    await submitRsvp(g.rsvpToken, { status: "DECLINED" });
    expect(await row(g.id)).toMatchObject({ dietChoices: [], kidsMeals: null });
  });

  it("at most 10 adults and 10 children, whatever number the invitation says", async () => {
    const big = await guest({ maxGuests: 4 });
    expect(await code(submitRsvp(big.rsvpToken, { status: "CONFIRMED", adults: 11, needsTransport: false }))).toBe("too_many_adults");
    expect(await code(submitRsvp(big.rsvpToken, { status: "CONFIRMED", adults: 1, children: 11, needsTransport: false }))).toBe("too_many_children");
    expect(await code(submitRsvp(big.rsvpToken, { status: "CONFIRMED", adults: 10, children: 10, needsTransport: false }))).toBe("ok");
    expect(await row(big.id)).toMatchObject({ adults: 10, children: 10, totalAttendees: 20, maxGuests: 4 });
    // Meals follow the 20 people: children's meals up to the 10 children
    const meals = { status: "CONFIRMED", adults: 10, children: 10, needsTransport: false, dietChoices: ["vegan", "kids"] };
    expect(await code(submitRsvp(big.rsvpToken, { ...meals, veganMeals: 10, kidsMeals: 11 }))).toBe("kidsMeals_invalid");
    expect(await code(submitRsvp(big.rsvpToken, { ...meals, veganMeals: 11, kidsMeals: 10 }))).toBe("meals_over_total");
    expect(await code(submitRsvp(big.rsvpToken, { ...meals, veganMeals: 10, kidsMeals: 10 }))).toBe("ok");
    // The database refuses larger numbers from any path
    await expect(prisma.guest.update({ where: { id: big.id }, data: { adults: 11, totalAttendees: 21 } })).rejects.toThrow();
    await expect(updateGuest(big.id, { rsvpStatus: "CONFIRMED", adults: 11, children: 0 })).rejects.toThrow("10");
  });

  it("conditional mandatory fields are enforced by the server", async () => {
    const g = await guest();
    const base = { status: "CONFIRMED", adults: 2, needsTransport: false };
    expect(await code(submitRsvp(g.rsvpToken, { ...base, dietChoices: ["allergy"] }))).toBe("allergy_required");
    expect(await code(submitRsvp(g.rsvpToken, { ...base, dietChoices: ["allergy"], allergyDetails: "   " }))).toBe("allergy_required");
    expect(await code(submitRsvp(g.rsvpToken, { ...base, dietChoices: ["none", "vegan"], veganMeals: 1 }))).toBe("diet_none_exclusive");
    expect(await code(submitRsvp(g.rsvpToken, { ...base, dietChoices: ["vegan"], veganMeals: 3 }))).toBe("veganMeals_invalid");
    expect(await code(submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 2 }))).toBe("transport_required");
    expect(await code(submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 2, needsTransport: true }))).toBe("pickup_required");
    expect(await prisma.rsvpResponse.count()).toBe(0);
    expect((await row(g.id)).rsvpStatus).toBe("PENDING");
  });

  it("not attending / not sure: no attendee, diet or transport answers are required or kept", async () => {
    const g = await guest();
    await submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 2, dietChoices: ["vegan"], veganMeals: 2, needsTransport: true, transportPickup: "חיפה" });
    // A stale client may still send the old values – they are ignored for a "no".
    await submitRsvp(g.rsvpToken, { status: "DECLINED", dietChoices: ["allergy"], needsTransport: true });
    expect(await row(g.id)).toMatchObject({ rsvpStatus: "DECLINED", adults: 0, children: 0, dietChoices: [], veganMeals: null, allergyDetails: null, needsTransport: null, transportPickup: null });
    await submitRsvp(g.rsvpToken, { status: "UNDECIDED" });
    expect(await row(g.id)).toMatchObject({ rsvpStatus: "UNDECIDED", adults: null, needsTransport: null });
  });

  it("editing an existing answer replaces the questionnaire values", async () => {
    const g = await guest();
    await submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 2, dietChoices: ["vegan", "allergy"], veganMeals: 2, allergyDetails: "שומשום", needsTransport: true, transportPickup: "חיפה" });
    await submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 3, dietChoices: ["none"], needsTransport: false, transportPickup: "חיפה" });
    expect(await row(g.id)).toMatchObject({ adults: 3, totalAttendees: 3, dietChoices: ["none"], veganMeals: null, allergyDetails: null, needsTransport: false, transportPickup: null, rsvpSubmissionCount: 2 });
    const history = await prisma.rsvpResponse.findMany({ where: { guestId: g.id }, orderBy: { createdAt: "asc" } });
    expect(history.map((h) => h.dietChoices)).toEqual([["vegan", "allergy"], ["none"]]);
    // The page shows the saved answer when the guest comes back
    const view = publicView(await row(g.id), await getSettings());
    expect(view.guest).toMatchObject({ status: "CONFIRMED", adults: 3, dietChoices: ["none"], needsTransport: false });
  });

  it("admin can make questions mandatory, optional or hidden", async () => {
    const g = await guest();
    await prisma.weddingSettings.update({ where: { id: 1 }, data: { dietaryRequired: true } });
    expect(await code(submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 1, needsTransport: false }))).toBe("diet_required");
    await prisma.weddingSettings.update({ where: { id: 1 }, data: { dietaryRequired: false, transportRequired: false } });
    expect(await code(submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 1 }))).toBe("ok");

    // Hidden questions: not validated, and earlier answers are kept untouched.
    await submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 1, dietChoices: ["vegetarian"], vegetarianMeals: 1, needsTransport: true, transportPickup: "עכו" });
    await prisma.weddingSettings.update({ where: { id: 1 }, data: { askDietary: false, askTransport: false } });
    await submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 1, dietChoices: ["allergy"], needsTransport: true });
    expect(await row(g.id)).toMatchObject({ dietChoices: ["vegetarian"], needsTransport: true, transportPickup: "עכו" });
    const view = publicView(await row(g.id), await getSettings());
    expect(view.wedding).toMatchObject({ askDietary: false, askTransport: false });
  });

  it("Save the Date answers never fill the catering / transport questions", async () => {
    await prisma.weddingSettings.update({ where: { id: 1 }, data: { rsvpPhase: "SAVE_THE_DATE" } });
    const g = await guest();
    await submitRsvp(g.rsvpToken, { status: "CONFIRMED", adults: 2, dietChoices: ["vegan"], veganMeals: 2, needsTransport: true, transportPickup: "חיפה" });
    expect(await row(g.id)).toMatchObject({ stdStatus: "CONFIRMED", dietChoices: [], needsTransport: null });
  });
});

describe("admin: filters, statistics and exports", () => {
  async function seed() {
    const a = await guest({ fullName: "אביגיל טבעונית", group: "משפחה" });
    const b = await guest({ fullName: "ברק צמחוני" });
    const c = await guest({ fullName: "גלית אלרגית" });
    const d = await guest({ fullName: "דוד לא מגיע" });
    await submitRsvp(a.rsvpToken, { status: "CONFIRMED", adults: 2, children: 1, dietChoices: ["vegan", "kids"], veganMeals: 2, kidsMeals: 1, needsTransport: true, transportPickup: "חיפה" });
    await submitRsvp(b.rsvpToken, { status: "CONFIRMED", adults: 2, dietChoices: ["vegetarian"], vegetarianMeals: 1, needsTransport: true, transportPickup: "חיפה" });
    await submitRsvp(c.rsvpToken, { status: "CONFIRMED", adults: 1, dietChoices: ["allergy"], allergyDetails: "בוטנים", needsTransport: false });
    await submitRsvp(d.rsvpToken, { status: "DECLINED" });
    return { a, b, c, d };
  }

  it("filters guests by requirement", async () => {
    await seed();
    const names = async (need: "vegan" | "vegetarian" | "kids" | "allergy" | "transport" | "any") => (await listGuests({ need })).map((g) => g.fullName).sort();
    expect(await names("vegan")).toEqual(["אביגיל טבעונית"]);
    expect(await names("vegetarian")).toEqual(["ברק צמחוני"]);
    expect(await names("kids")).toEqual(["אביגיל טבעונית"]);
    expect(await names("allergy")).toEqual(["גלית אלרגית"]);
    expect(await names("transport")).toEqual(["אביגיל טבעונית", "ברק צמחוני"]);
    expect(await names("any")).toEqual(["אביגיל טבעונית", "ברק צמחוני", "גלית אלרגית"]);
    expect((await listGuests({ need: "transport", group: "משפחה" })).map((g) => g.fullName)).toEqual(["אביגיל טבעונית"]);
  });

  it("dashboard statistics", async () => {
    await seed();
    const s = await computeStats();
    expect(s.confirmedAttendees).toBe(6);
    expect(s.confirmedAdults).toBe(5);
    expect(s.confirmedChildren).toBe(1);
    expect(s.requirements).toMatchObject({ veganMeals: 2, vegetarianMeals: 1, kidsMeals: 1, allergyGuests: 1, allergies: ["בוטנים"], transportGuests: 2, transportPeople: 5, noTransport: 1 });
    expect(s.requirements.pickupLocations).toEqual([{ location: "חיפה", guests: 2, people: 5 }]);
    expect(s.website.dietaryRequests).toBe(3);
  });

  it("Excel and CSV exports have the new columns", async () => {
    await seed();
    const guests = await listGuests({});
    const csv = guestsToCsv(guests);
    for (const h of ["מבוגרים", "ילדים", "דרישות אוכל", "מנות טבעוניות", "מנות צמחוניות", "מנות ילדים", "אלרגיה למזון", "פירוט אלרגיה", "צריכים הסעה", "נקודת איסוף"]) expect(csv).toContain(h);
    expect(csv).toContain("בוטנים");

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await guestsToXlsx(guests)) as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    const headers = (ws.getRow(1).values as unknown[]).slice(1) as string[];
    const col = (h: string) => headers.indexOf(h) + 1;
    const byName = new Map<string, ExcelJS.Row>();
    ws.eachRow((r, i) => i > 1 && byName.set(String(r.getCell(col("שם מלא")).value), r));
    const a = byName.get("אביגיל טבעונית")!;
    expect(a.getCell(col("דרישות אוכל")).value).toBe("מנה טבעונית, מנת ילדים (גילאי 3–10)");
    expect(a.getCell(col("מבוגרים")).value).toBe(2);
    expect(a.getCell(col("ילדים")).value).toBe(1);
    expect(a.getCell(col("מנות טבעוניות")).value).toBe(2);
    expect(a.getCell(col("מנות ילדים")).value).toBe(1);
    expect(a.getCell(col("צריכים הסעה")).value).toBe("כן");
    expect(a.getCell(col("נקודת איסוף")).value).toBe("חיפה");
    const c = byName.get("גלית אלרגית")!;
    expect(c.getCell(col("אלרגיה למזון")).value).toBe("כן");
    expect(c.getCell(col("פירוט אלרגיה")).value).toBe("בוטנים");
    expect(c.getCell(col("צריכים הסעה")).value).toBe("לא");
    expect(byName.get("ברק צמחוני")!.getCell(col("מנות צמחוניות")).value).toBe(1);
    // The totals row sums people and special meals of the confirmed guests
    let totals: ExcelJS.Row | undefined;
    ws.eachRow((r) => r.getCell(1).value === "סה״כ מאושרים" && (totals = r));
    expect(totals!.getCell(col("מבוגרים")).value).toBe(5);
    expect(totals!.getCell(col("ילדים")).value).toBe(1);
    expect(totals!.getCell(col("סה״כ")).value).toBe(6);
    expect(totals!.getCell(col("מנות טבעוניות")).value).toBe(2);
    expect(totals!.getCell(col("מנות צמחוניות")).value).toBe(1);
    expect(totals!.getCell(col("מנות ילדים")).value).toBe(1);
  });
});

describe("real wedding details", () => {
  it("the migration replaces only sample settings, without inventing a time or address", async () => {
    const sql = readFileSync("prisma/migrations/20261220090000_rsvp_questionnaire/migration.sql", "utf8");
    const update = sql.slice(sql.indexOf("UPDATE \"WeddingSettings\""));
    await prisma.weddingSettings.update({
      where: { id: 1 },
      data: { brideName: "נועה", groomName: "איתי", weddingDate: "2027-02-05", weddingTime: "19:30", venueName: "אולמי הדוגמה", venueAddress: "רחוב הדמיון 12, עיר לדוגמה", mapsLink: "https://waze.com/ul?q=example", rsvpDeadline: "2027-01-22" },
    });
    await prisma.$executeRawUnsafe(update);
    const s = await getSettings();
    expect(s).toMatchObject({ ...WEDDING_DETAILS, weddingTime: "", venueAddress: "", mapsLink: "", rsvpDeadline: "" });

    // Details the couple already entered are never overwritten.
    await prisma.weddingSettings.update({ where: { id: 1 }, data: { weddingTime: "19:15", venueAddress: "כתובת אמיתית" } });
    await prisma.$executeRawUnsafe(update);
    expect(await getSettings()).toMatchObject({ weddingTime: "19:15", venueAddress: "כתובת אמיתית" });
    await prisma.weddingSettings.update({ where: { id: 1 }, data: { brideName: "אחרת" } });
    await prisma.$executeRawUnsafe(update);
    expect((await getSettings()).brideName).toBe("אחרת");
  });

  it("are shown consistently on the website, calendar and countdown", async () => {
    await prisma.weddingSettings.update({ where: { id: 1 }, data: { ...WEDDING_DETAILS, weddingTime: "", venueAddress: "", mapsLink: "" } });
    const s = await getSettings();
    const g = await guest();
    const v = publicView(g, s);
    expect(v.wedding).toMatchObject({ couple: "מיקה ואורי", brideName: "מיקה", groomName: "אורי", dateText: "יום חמישי, 29.7.2027", venueName: "גן הפקאן", time: "", venueAddress: "" });
    expect(v.wedding.startsAt).toBe("2027-07-28T21:00:00.000Z"); // 29.7.2027 00:00 Asia/Jerusalem
    expect(buildIcs(s, "x")).toContain("DTSTART;VALUE=DATE:20270729");
  });
});
