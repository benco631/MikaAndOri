import { describe, it, expect, beforeAll } from "vitest";
import { prisma } from "@/lib/db";
import { computeStats } from "@/lib/stats";
import { scheduleReminders } from "@/lib/reminders";
import { buildWedding, expectedStats, type SimGuest } from "../fixtures/wedding-scenarios";
import { runWedding } from "../fixtures/run-wedding";
import { resetDb } from "../helpers";

let guests: SimGuest[];
let ids: Map<string, string>;

describe("300-guest wedding simulation", () => {
  beforeAll(async () => {
    await resetDb({ flow: "chatbot" }); // legacy chatbot simulation
    guests = buildWedding(300);
    ids = await runWedding(guests);
  }, 180_000);

  it("every guest reaches exactly the expected outcome", async () => {
    const rows = await prisma.guest.findMany();
    const byPhone = new Map(rows.map((r) => [r.phone, r]));
    const mismatches: string[] = [];
    for (const g of guests) {
      const row = byPhone.get(g.phone)!;
      const e = g.scenario.expected;
      const problems: string[] = [];
      if (row.rsvpStatus !== e.status) problems.push(`status ${row.rsvpStatus}≠${e.status}`);
      if (e.adults !== undefined && row.adults !== e.adults) problems.push(`adults ${row.adults}≠${e.adults}`);
      if (e.children !== undefined && row.children !== e.children) problems.push(`children ${row.children}≠${e.children}`);
      if (e.status === "CONFIRMED" && row.totalAttendees !== (e.adults ?? 0) + (e.children ?? 0)) problems.push("total");
      if (e.attention && !row.needsAttention) problems.push("expected attention flag");
      if (e.optedOut && row.consentStatus !== "OPTED_OUT") problems.push("expected opt-out");
      if (problems.length) mismatches.push(`${g.scenario.key}: ${problems.join(", ")}`);
    }
    expect([...new Set(mismatches)]).toEqual([]);
  });

  it("dashboard statistics are exact", async () => {
    const s = await computeStats();
    const e = expectedStats(guests);
    expect(s).toMatchObject({
      totalContacts: e.totalContacts,
      confirmedContacts: e.confirmedContacts,
      confirmedAdults: e.confirmedAdults,
      confirmedChildren: e.confirmedChildren,
      confirmedAttendees: e.confirmedAttendees,
      declined: e.declined,
      undecided: e.undecided,
      optedOut: e.optedOut,
      noConsent: e.noConsent,
      notInvited: e.notInvited,
      failedDeliveries: e.failedDeliveries,
      invitedCapacity: e.invitedCapacity,
    });
    const groupTotal = s.groups.reduce((a, g) => a + g.confirmedGuests, 0);
    expect(groupTotal).toBe(e.confirmedAttendees);
    expect(s.groups.reduce((a, g) => a + g.contacts, 0)).toBe(300);
  });

  it("no guest ever received two copies of the same reply or invitation", async () => {
    const dupInvites = await prisma.$queryRaw<{ n: bigint }[]>`
      SELECT COUNT(*) AS n FROM (SELECT "guestId" FROM "Message" WHERE source = 'INVITATION' GROUP BY "guestId" HAVING COUNT(*) > 1) t`;
    expect(Number(dupInvites[0].n)).toBe(0);
    const inbound = await prisma.message.count({ where: { direction: "INBOUND" } });
    const expectedInbound = guests.reduce((a, g) => a + g.scenario.steps.length, 0);
    expect(inbound).toBe(expectedInbound); // duplicate webhooks were stored once
  });

  it("nothing was left unprocessed and no job died", async () => {
    expect(await prisma.message.count({ where: { direction: "INBOUND", processedAt: null } })).toBe(0);
    expect(await prisma.job.count({ where: { status: { in: ["DEAD", "RUNNING"] } } })).toBe(0);
    expect(await prisma.message.count({ where: { direction: "OUTBOUND", status: "QUEUED" } })).toBe(0);
  });

  it("reminders go only to eligible guests, once per rule", async () => {
    // Pretend invitations went out 4 days ago.
    await prisma.guest.updateMany({ where: { invitedAt: { not: null } }, data: { invitedAt: new Date(Date.now() - 4 * 86_400_000) } });
    const queued = await scheduleReminders(new Date(), { ignoreQuietHours: true });
    const eligible = guests.filter(
      (g) =>
        g.scenario.invite !== false &&
        g.scenario.consent !== false &&
        !g.scenario.failDelivery &&
        !g.scenario.expected.optedOut &&
        (g.scenario.expected.status === "PENDING" || g.scenario.expected.status === "UNDECIDED"),
    );
    expect(queued).toBe(eligible.length);
    expect(await scheduleReminders(new Date(), { ignoreQuietHours: true })).toBe(0);
    const remindedIds = (await prisma.message.findMany({ where: { source: "REMINDER" }, select: { guestId: true } })).map((m) => m.guestId);
    const forbidden = guests.filter((g) => ["CONFIRMED", "DECLINED"].includes(g.scenario.expected.status) || g.scenario.expected.optedOut).map((g) => ids.get(g.phone));
    expect(remindedIds.filter((id) => forbidden.includes(id!))).toEqual([]);
  });
});
