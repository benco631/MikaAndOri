import { prisma, type Db } from "./db";

/** messages = business-initiated templates (invitations/reminders); replies = free-form in-window messages. */
export type UsageKind = "messages" | "replies" | "ai_calls";

/** YYYY-MM-DD in the configured timezone. */
export function localDay(date = new Date(), tz = process.env.APP_TIMEZONE || "Asia/Jerusalem"): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

export async function getUsage(kind: UsageKind, db: Db = prisma, date = new Date()): Promise<number> {
  const row = await db.usageCounter.findUnique({ where: { key: `${localDay(date)}:${kind}` } });
  return row?.count ?? 0;
}

/**
 * Atomically reserve one unit of budget. Returns false (and reserves nothing)
 * if the daily limit is reached. A limit of 0 means "blocked".
 */
export async function tryConsume(kind: UsageKind, limit: number, db: Db = prisma, date = new Date()): Promise<boolean> {
  const key = `${localDay(date)}:${kind}`;
  await db.usageCounter.upsert({ where: { key }, create: { key, count: 0 }, update: {} });
  const updated = await db.usageCounter.updateMany({ where: { key, count: { lt: limit } }, data: { count: { increment: 1 } } });
  return updated.count === 1;
}

/** Give back a reserved unit (the send was not attempted after all). */
export async function refund(kind: UsageKind, db: Db = prisma, date = new Date()): Promise<void> {
  await db.usageCounter.updateMany({ where: { key: `${localDay(date)}:${kind}`, count: { gt: 0 } }, data: { count: { decrement: 1 } } });
}
