import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { prisma } from "@/lib/db";
import { importGuests, parseCsv, parsePastedList, parseXlsx } from "@/lib/guests/import";
import { guestsToCsv, guestsToXlsx } from "@/lib/guests/export";
import { resetDb } from "../helpers";

beforeEach(resetDb);

describe("guest import", () => {
  it("imports the sample CSV with Hebrew headers, normalizing phones", async () => {
    const rows = parseCsv(readFileSync("samples/guests-sample.csv", "utf8"));
    expect(rows.length).toBeGreaterThan(10);
    const report = await importGuests(rows);
    expect(report.errors).toEqual([expect.objectContaining({ error: "מספר טלפון לא תקין" })]);
    expect(report.duplicates).toBe(1); // the sample includes one duplicate number in a different format
    const all = await prisma.guest.findMany();
    expect(all.every((g) => g.phone.startsWith("+"))).toBe(true);
    const family = await prisma.guest.findMany({ where: { group: "משפחה" } });
    expect(family.length).toBeGreaterThan(0);
    const withConsent = await prisma.guest.count({ where: { consentStatus: "GRANTED" } });
    expect(withConsent).toBeGreaterThan(0);
  });

  it("prevents duplicates across imports and can update", async () => {
    await importGuests([{ fullName: "א", phone: "050-1234567" }]);
    const skip = await importGuests([{ fullName: "ב", phone: "+972501234567" }]);
    expect(skip).toMatchObject({ created: 0, duplicates: 1 });
    const upd = await importGuests([{ fullName: "ב", phone: "0501234567", group: "עבודה" }], { onDuplicate: "update" });
    expect(upd.updated).toBe(1);
    const g = await prisma.guest.findUniqueOrThrow({ where: { phone: "+972501234567" } });
    expect(g).toMatchObject({ fullName: "ב", group: "עבודה" });
  });

  it("parses a pasted list in several formats", async () => {
    const rows = parsePastedList("050-1111111\nמשה לוי, 052-2222222\n053-3333333 רות\t\n\nשם בלי טלפון");
    expect(rows).toEqual([
      { fullName: "", phone: "050-1111111" },
      { fullName: "משה לוי", phone: "052-2222222" },
      { fullName: "רות", phone: "053-3333333" },
      { fullName: "שם בלי טלפון", phone: "" },
    ]);
    const report = await importGuests(rows, { consentForAll: true, defaultGroup: "חברים" });
    expect(report.created).toBe(3);
    expect(report.errors).toHaveLength(1);
    expect(await prisma.guest.count({ where: { consentStatus: "GRANTED", group: "חברים" } })).toBe(3);
  });

  it("rejects invalid max guests", async () => {
    const r = await importGuests([{ fullName: "x", phone: "0501234567", maxGuests: "abc" }]);
    expect(r.errors[0].error).toContain("מספר מוזמנים לא תקין");
  });
});

describe("guest export", () => {
  it("CSV has a BOM, Hebrew headers and neutralizes formula injection", async () => {
    await prisma.guest.create({ data: { fullName: "=HYPERLINK(\"x\")", phone: "+972501234567", notes: "+SUM(A1)" } });
    const csv = guestsToCsv(await prisma.guest.findMany());
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain("שם מלא");
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain("'+SUM");
  });

  it("XLSX round-trips through the importer", async () => {
    await importGuests(parseCsv(readFileSync("samples/guests-sample.csv", "utf8")));
    const before = await prisma.guest.count();
    const buf = await guestsToXlsx(await prisma.guest.findMany());
    const rows = await parseXlsx(buf);
    // last two rows are the blank spacer and the totals row (no phone) – they produce errors, not guests
    await resetDb();
    const report = await importGuests(rows);
    expect(report.created).toBe(before);
  });
});
