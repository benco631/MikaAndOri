/**
 * Reminder scheduling.
 *
 * Eligible: invited guests who are PENDING or UNDECIDED, with consent GRANTED,
 * not opted out and not under manual takeover. Confirmed/declined guests never
 * get reminders. Each rule fires at most once per invitation (idempotency key),
 * at most one reminder per guest per run and per ~20h, only during
 * daytime hours and not on Shabbat (Israel time).
 */
import type { Guest } from "@/generated/prisma/client";
import { prisma } from "./db";
import { audit } from "./audit";
import { getSettings, type ReminderRule, type Settings } from "./settings";
import { queueOutbound } from "./whatsapp/outbound";
import { buildReminderPayload } from "./invitations";
import { env, whatsappSendingEnabled } from "./env";
import { weddingIsOver } from "./rsvp/time";

const MIN_GAP_MS = 20 * 60 * 60 * 1000;
const SEND_FROM_HOUR = 9;
const SEND_UNTIL_HOUR = 21;

function localParts(date: Date, tz: string) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "numeric", hourCycle: "h23" }).formatToParts(date);
  return {
    weekday: parts.find((p) => p.type === "weekday")?.value ?? "",
    hour: Number(parts.find((p) => p.type === "hour")?.value ?? 0),
  };
}

export function isQuietTime(now: Date, tz = process.env.APP_TIMEZONE || "Asia/Jerusalem"): boolean {
  const { weekday, hour } = localParts(now, tz);
  if (hour < SEND_FROM_HOUR || hour >= SEND_UNTIL_HOUR) return true;
  if (weekday === "Sat") return true;
  if (weekday === "Fri" && hour >= 14) return true;
  return false;
}

/** Due time of a rule for a guest, or null if it can't be computed. Deadline dates are treated as 10:00 Israel time (≈07:00–08:00 UTC). */
export function ruleDueAt(rule: ReminderRule, invitedAt: Date, deadline: string): Date | null {
  if (rule.kind === "after_invite") return new Date(invitedAt.getTime() + rule.days * 86_400_000);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(deadline);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 7, 0) - rule.days * 86_400_000);
}

export function deadlinePassed(deadline: string, now: Date): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(deadline);
  if (!m) return false;
  return now.getTime() > Date.UTC(+m[1], +m[2] - 1, +m[3], 21, 59); // end of day, Israel time
}

/**
 * A due rule is only sent if it became due recently. After a long pause (worker stopped for
 * weeks, reminders disabled, server restored from a backup) old rules are dropped instead of
 * reaching guests out of context.
 */
export const MAX_REMINDER_LATENESS_MS = 48 * 3_600_000;

/** Which rule (index) should fire now for this guest, if any. Only the latest due rule fires; missed older ones are skipped. */
export function dueRuleIndex(guest: Pick<Guest, "invitedAt" | "lastReminderAt" | "reminderCount">, s: Pick<Settings, "reminderSchedule" | "rsvpDeadline"> & { weddingDate?: string }, now: Date): number | null {
  if (!guest.invitedAt) return null;
  if (guest.lastReminderAt && now.getTime() - guest.lastReminderAt.getTime() < MIN_GAP_MS) return null;
  if (deadlinePassed(s.rsvpDeadline, now)) return null;
  if (s.weddingDate && weddingIsOver(s.weddingDate, now)) return null;
  const due = s.reminderSchedule
    .map((rule, index) => ({ index, at: ruleDueAt(rule, guest.invitedAt!, s.rsvpDeadline) }))
    .filter((r): r is { index: number; at: Date } => r.at !== null && r.at <= now && r.at > guest.invitedAt!)
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  if (due.length === 0) return null;
  // Number of reminders already sent = how many due rules are "used up".
  if (guest.reminderCount >= due.length) return null;
  const latest = due[due.length - 1];
  if (now.getTime() - latest.at.getTime() > MAX_REMINDER_LATENESS_MS) return null;
  return latest.index;
}

export async function scheduleReminders(now = new Date(), opts: { ignoreQuietHours?: boolean } = {}): Promise<number> {
  if (env().REMINDERS === "disabled" || !whatsappSendingEnabled()) return 0;
  const settings = await getSettings();
  if (settings.messagingPaused || !settings.remindersEnabled) return 0;
  if (!opts.ignoreQuietHours && isQuietTime(now)) return 0;

  const candidates = await prisma.guest.findMany({
    where: {
      rsvpStatus: { in: ["PENDING", "UNDECIDED"] },
      consentStatus: "GRANTED",
      humanTakeover: false,
      invitedAt: { not: null },
      inviteStatus: { in: ["SENT", "DELIVERED", "READ"] },
      // The website flow needs a working personal link – never remind with a revoked one.
      ...(settings.guestFlow === "chatbot" ? {} : { rsvpToken: { not: null } }),
    },
  });

  let queued = 0;
  for (const g of candidates) {
    const idx = dueRuleIndex(g, settings, now);
    if (idx === null) continue;
    const key = `reminder:${g.id}:${g.invitedAt!.getTime()}:${idx}`;
    const created = await prisma.$transaction(async (tx) => {
      const res = await queueOutbound(tx, { guestId: g.id, source: "REMINDER", payload: buildReminderPayload(g, settings), idempotencyKey: key });
      if (res.created) {
        await tx.guest.update({ where: { id: g.id }, data: { reminderCount: { increment: 1 }, lastReminderAt: now } });
      }
      return res.created;
    });
    if (created) queued++;
  }
  if (queued) await audit("reminders.queued", { actor: "worker", details: { queued } });
  return queued;
}
