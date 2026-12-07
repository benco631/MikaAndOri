/**
 * Persistent job queue on PostgreSQL.
 *  - Jobs survive restarts (they are rows).
 *  - Multiple workers can run safely (FOR UPDATE SKIP LOCKED).
 *  - idempotencyKey makes enqueueing the same logical job twice a no-op.
 *  - Failures retry with exponential backoff, then become DEAD.
 */
import { Prisma, type Job } from "@/generated/prisma/client";
import type { Db } from "../db";

export class DeferError extends Error {
  constructor(public readonly delayMs: number, reason: string) {
    super(reason);
  }
}

/** A failure that must not be retried. */
export class PermanentJobError extends Error {}

export async function enqueueJob(
  db: Db,
  type: string,
  payload: Prisma.InputJsonValue,
  opts: { runAt?: Date; idempotencyKey?: string; maxAttempts?: number } = {},
): Promise<Job | null> {
  try {
    return await db.job.create({
      data: { type, payload, runAt: opts.runAt ?? new Date(), idempotencyKey: opts.idempotencyKey, maxAttempts: opts.maxAttempts ?? 5 },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return null; // duplicate
    throw err;
  }
}

export async function claimJobs(db: Db, workerId: string, limit = 10): Promise<Job[]> {
  return db.$queryRaw<Job[]>`
    UPDATE "Job" SET status = 'RUNNING', "lockedAt" = now(), "lockedBy" = ${workerId},
           attempts = attempts + 1, "updatedAt" = now()
    WHERE id IN (
      SELECT id FROM "Job"
      WHERE status IN ('PENDING', 'FAILED') AND "runAt" <= now()
      ORDER BY "runAt" ASC, "createdAt" ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING *`;
}

export function backoffMs(attempts: number): number {
  return Math.min(60 * 60 * 1000, 2 ** attempts * 5000);
}

export async function completeJob(db: Db, id: string) {
  await db.job.update({ where: { id }, data: { status: "DONE", lockedAt: null, lockedBy: null } });
}

export async function failJob(db: Db, job: Job, error: string, permanent = false) {
  const dead = permanent || job.attempts >= job.maxAttempts;
  await db.job.update({
    where: { id: job.id },
    data: {
      status: dead ? "DEAD" : "FAILED",
      lastError: error.slice(0, 500),
      runAt: dead ? job.runAt : new Date(Date.now() + backoffMs(job.attempts)),
      lockedAt: null,
      lockedBy: null,
    },
  });
  return dead;
}

/** Postpone without consuming an attempt (e.g. messaging paused, budget reached). */
export async function deferJob(db: Db, job: Job, delayMs: number, reason: string) {
  await db.job.update({
    where: { id: job.id },
    data: { status: "PENDING", attempts: Math.max(0, job.attempts - 1), runAt: new Date(Date.now() + delayMs), lastError: reason.slice(0, 500), lockedAt: null, lockedBy: null },
  });
}

/** Return jobs stuck in RUNNING (crashed worker) to the queue. */
export async function recoverStaleJobs(db: Db, olderThanMs = 10 * 60 * 1000) {
  const res = await db.job.updateMany({
    where: { status: "RUNNING", lockedAt: { lt: new Date(Date.now() - olderThanMs) } },
    data: { status: "FAILED", lockedAt: null, lockedBy: null, lastError: "recovered after worker crash" },
  });
  return res.count;
}

/**
 * Housekeeping: finished jobs and webhook dedupe keys are only needed for a while.
 * (Meta retries webhooks for up to 7 days, so dedupe keys are kept for 30.)
 */
export async function purgeOldRecords(db: Db, now = new Date()) {
  const day = 86_400_000;
  const jobs = await db.job.deleteMany({ where: { status: "DONE", updatedAt: { lt: new Date(now.getTime() - 7 * day) } } });
  const events = await db.webhookEvent.deleteMany({ where: { receivedAt: { lt: new Date(now.getTime() - 30 * day) } } });
  return { jobs: jobs.count, webhookEvents: events.count };
}
