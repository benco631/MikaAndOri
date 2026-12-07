/**
 * Background worker: processes the persistent job queue and schedules reminders.
 * Run with `npm run worker` (or as the `worker` service in docker compose).
 */
import "dotenv/config";
import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import { env } from "@/lib/env";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { enqueueJob, purgeOldRecords, recoverStaleJobs } from "@/lib/queue/queue";
import { recordSystemState } from "@/lib/system-state";
import { runOnce } from "@/lib/queue/handlers";

const workerId = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
const REMINDER_INTERVAL_MS = 5 * 60 * 1000;
const MAINTENANCE_INTERVAL_MS = 60 * 1000;
let stopping = false;

async function main() {
  const e = env();
  logger.info("worker starting", { workerId, whatsappMode: e.WHATSAPP_MODE, nluMode: e.NLU_MODE });
  let lastReminderTick = 0;
  let lastMaintenance = 0;
  while (!stopping) {
    try {
      const now = Date.now();
      if (now - lastReminderTick >= REMINDER_INTERVAL_MS) {
        lastReminderTick = now;
        const bucket = Math.floor(now / REMINDER_INTERVAL_MS);
        await enqueueJob(prisma, "schedule_reminders", {}, { idempotencyKey: `schedule_reminders:${bucket}`, maxAttempts: 1 });
      }
      if (now - lastMaintenance >= MAINTENANCE_INTERVAL_MS) {
        lastMaintenance = now;
        await maintenance(e.WHATSAPP_MODE);
      }
      const n = await runOnce(workerId);
      if (n === 0) await sleep(e.WORKER_POLL_INTERVAL_MS);
    } catch (err) {
      logger.error("worker loop error", { error: (err as Error).message });
      await sleep(5000);
    }
  }
  await prisma.$disconnect();
  logger.info("worker stopped", { workerId });
}

/** Recover jobs from crashed workers, purge old records, and publish a heartbeat for the status page. */
async function maintenance(mode: string) {
  const recovered = await recoverStaleJobs(prisma);
  if (recovered) logger.warn("recovered stale jobs", { count: recovered });
  const purged = await purgeOldRecords(prisma);
  if (purged.jobs || purged.webhookEvents) logger.info("purged old records", purged);
  await recordSystemState("worker_heartbeat", { at: new Date().toISOString(), workerId, mode });
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    stopping = true;
  });
}

main().catch((err) => {
  logger.error("worker crashed", { error: (err as Error).message });
  process.exit(1);
});
