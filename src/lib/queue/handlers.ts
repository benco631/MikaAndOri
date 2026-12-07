import type { Job } from "@/generated/prisma/client";
import { prisma } from "../db";
import { logger } from "../logger";
import { processInbound } from "../conversation/process-inbound";
import { sendQueuedMessage } from "../whatsapp/outbound";
import { processWebhookPayload } from "../whatsapp/webhook";
import { buildStatusPayload } from "../whatsapp/simulator";
import { scheduleReminders } from "../reminders";
import { claimJobs, completeJob, deferJob, failJob, DeferError, PermanentJobError } from "./queue";

type Handler = (job: Job) => Promise<void>;

export const handlers: Record<string, Handler> = {
  process_inbound: processInbound,
  send_message: sendQueuedMessage,
  schedule_reminders: async () => {
    await scheduleReminders();
  },
  sim_status: async (job) => {
    const { waMessageId, status, toE164 } = job.payload as { waMessageId: string; status: "delivered" | "read" | "failed"; toE164: string };
    await processWebhookPayload(buildStatusPayload(waMessageId, toE164, status));
  },
};

export async function runJob(job: Job): Promise<"done" | "deferred" | "failed" | "dead"> {
  const handler = handlers[job.type];
  if (!handler) {
    await failJob(prisma, job, `unknown job type ${job.type}`, true);
    return "dead";
  }
  try {
    await handler(job);
    await completeJob(prisma, job.id);
    return "done";
  } catch (err) {
    if (err instanceof DeferError) {
      await deferJob(prisma, job, err.delayMs, err.message);
      return "deferred";
    }
    const permanent = err instanceof PermanentJobError;
    const dead = await failJob(prisma, job, (err as Error).message ?? "error", permanent);
    logger.warn("job failed", { jobId: job.id, type: job.type, attempts: job.attempts, dead });
    return dead ? "dead" : "failed";
  }
}

/** Claim and run one batch. Returns the number of jobs processed. */
export async function runOnce(workerId: string, batch = 10): Promise<number> {
  const jobs = await claimJobs(prisma, workerId, batch);
  for (const job of jobs) await runJob(job);
  return jobs.length;
}

/** Tests / simulator: run until no job is due (bounded). */
export async function drainQueue(workerId = "drain", maxRounds = 50): Promise<number> {
  let total = 0;
  for (let i = 0; i < maxRounds; i++) {
    const n = await runOnce(workerId);
    total += n;
    if (n === 0) break;
  }
  return total;
}
