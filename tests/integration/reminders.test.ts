import { describe, it, expect, beforeEach } from "vitest";
import { prisma } from "@/lib/db";
import { scheduleReminders, isQuietTime, dueRuleIndex } from "@/lib/reminders";
import { sendInvitations } from "@/lib/invitations";
import { createGuest, flushAll, resetDb } from "../helpers";

beforeEach(resetDb);

const DAY = 86_400_000;

async function invitedGuest(phone: string, daysAgo: number, extra: Record<string, unknown> = {}) {
  const g = await createGuest({ phone, ...extra });
  await sendInvitations([g.id]);
  await flushAll();
  await prisma.guest.update({ where: { id: g.id }, data: { invitedAt: new Date(Date.now() - daysAgo * DAY) } });
  return g;
}

describe("reminders", () => {
  it("sends the first reminder after 3 days, only once", async () => {
    const g = await invitedGuest("+972501111111", 4);
    expect(await scheduleReminders(new Date(), { ignoreQuietHours: true })).toBe(1);
    expect(await scheduleReminders(new Date(), { ignoreQuietHours: true })).toBe(0);
    await flushAll();
    const reminders = await prisma.message.findMany({ where: { guestId: g.id, source: "REMINDER" } });
    expect(reminders).toHaveLength(1);
    expect(reminders[0].kind).toBe("template");
    expect((await prisma.guest.findUniqueOrThrow({ where: { id: g.id } })).reminderCount).toBe(1);
  });

  it("never reminds confirmed, declined, opted-out, no-consent or taken-over guests", async () => {
    await invitedGuest("+972501111111", 4, { rsvpStatus: "CONFIRMED" });
    await invitedGuest("+972502222222", 4, { rsvpStatus: "DECLINED" });
    const opted = await invitedGuest("+972503333333", 4);
    await prisma.guest.update({ where: { id: opted.id }, data: { consentStatus: "OPTED_OUT" } });
    const noConsent = await invitedGuest("+972504444444", 4);
    await prisma.guest.update({ where: { id: noConsent.id }, data: { consentStatus: "UNKNOWN" } });
    await invitedGuest("+972505555555", 4, { humanTakeover: true });
    expect(await scheduleReminders(new Date(), { ignoreQuietHours: true })).toBe(0);
  });

  it("reminds undecided guests", async () => {
    await invitedGuest("+972501111111", 4, { rsvpStatus: "UNDECIDED" });
    expect(await scheduleReminders(new Date(), { ignoreQuietHours: true })).toBe(1);
  });

  it("does nothing while messaging is paused", async () => {
    await invitedGuest("+972501111111", 4);
    await prisma.weddingSettings.update({ where: { id: 1 }, data: { messagingPaused: true } });
    expect(await scheduleReminders(new Date(), { ignoreQuietHours: true })).toBe(0);
  });

  it("does not send reminders for failed invitations", async () => {
    const g = await invitedGuest("+972501111111", 4);
    await prisma.guest.update({ where: { id: g.id }, data: { inviteStatus: "FAILED" } });
    expect(await scheduleReminders(new Date(), { ignoreQuietHours: true })).toBe(0);
  });
});

describe("reminder timing rules", () => {
  const schedule = [
    { kind: "after_invite" as const, days: 3 },
    { kind: "after_invite" as const, days: 7 },
    { kind: "before_deadline" as const, days: 2 },
  ];
  const invitedAt = new Date("2027-05-01T10:00:00Z");
  const s = { reminderSchedule: schedule, rsvpDeadline: "2027-06-01" };

  it("follows 3 days → 7 days → 2 days before deadline", () => {
    const g = (count: number, last: Date | null = null) => ({ invitedAt, lastReminderAt: last, reminderCount: count });
    expect(dueRuleIndex(g(0), s, new Date("2027-05-03T12:00:00Z"))).toBeNull();
    expect(dueRuleIndex(g(0), s, new Date("2027-05-04T12:00:00Z"))).toBe(0);
    expect(dueRuleIndex(g(1), s, new Date("2027-05-05T12:00:00Z"))).toBeNull();
    expect(dueRuleIndex(g(1), s, new Date("2027-05-08T12:00:00Z"))).toBe(1);
    expect(dueRuleIndex(g(2), s, new Date("2027-05-30T12:00:00Z"))).toBe(2);
    expect(dueRuleIndex(g(3), s, new Date("2027-05-31T12:00:00Z"))).toBeNull();
    // spacing: no two reminders within 20 hours
    expect(dueRuleIndex(g(1, new Date("2027-05-08T00:00:00Z")), s, new Date("2027-05-08T12:00:00Z"))).toBeNull();
    // after the deadline: nothing
    expect(dueRuleIndex(g(0), s, new Date("2027-06-02T12:00:00Z"))).toBeNull();
  });

  it("skips missed reminders instead of sending a burst", () => {
    const g = { invitedAt, lastReminderAt: null, reminderCount: 0 };
    expect(dueRuleIndex(g, s, new Date("2027-05-09T12:00:00Z"))).toBe(1);
  });

  it("quiet hours: nights and Shabbat (Israel time)", () => {
    expect(isQuietTime(new Date("2027-05-05T09:00:00Z"))).toBe(false); // Wed 12:00
    expect(isQuietTime(new Date("2027-05-05T20:00:00Z"))).toBe(true); // Wed 23:00
    expect(isQuietTime(new Date("2027-05-07T13:00:00Z"))).toBe(true); // Fri 16:00
    expect(isQuietTime(new Date("2027-05-08T09:00:00Z"))).toBe(true); // Sat 12:00
  });
});
