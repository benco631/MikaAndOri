/**
 * Outbound pipeline: queueOutbound() records the message + a send job in one
 * transaction (idempotent by key); sendQueuedMessage() runs in the worker and
 * enforces every messaging policy right before the provider call.
 */
import type { Job, MessageSource, Prisma } from "@/generated/prisma/client";
import { prisma, type Db } from "../db";
import { logger } from "../logger";
import { getSettings } from "../settings";
import { tryConsume } from "../usage";
import { DeferError, PermanentJobError, enqueueJob } from "../queue/queue";
import { getWhatsAppProvider } from "./provider";
import { WhatsAppSendError, renderPayloadText, type OutboundPayload } from "./types";

export const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export function withinServiceWindow(lastInboundAt: Date | null, now = new Date()): boolean {
  return !!lastInboundAt && now.getTime() - lastInboundAt.getTime() < SERVICE_WINDOW_MS;
}

export async function queueOutbound(
  db: Db,
  args: {
    guestId: string;
    source: MessageSource;
    payload: OutboundPayload;
    idempotencyKey: string;
    /** Allowed even after opt-out (only the opt-out acknowledgement). */
    allowAfterOptOut?: boolean;
    runAt?: Date;
  },
): Promise<{ messageId: string; created: boolean }> {
  const existing = await db.message.findUnique({ where: { idempotencyKey: args.idempotencyKey }, select: { id: true } });
  if (existing) return { messageId: existing.id, created: false };
  const msg = await db.message.create({
    data: {
      guestId: args.guestId,
      direction: "OUTBOUND",
      source: args.source,
      kind: args.payload.type,
      body: renderPayloadText(args.payload),
      payload: { ...args.payload, allowAfterOptOut: args.allowAfterOptOut ?? false } as Prisma.InputJsonValue,
      status: "QUEUED",
      idempotencyKey: args.idempotencyKey,
    },
  });
  await enqueueJob(db, "send_message", { messageId: msg.id }, { idempotencyKey: `send:${msg.id}`, runAt: args.runAt });
  return { messageId: msg.id, created: true };
}

const AUTOMATED: MessageSource[] = ["AUTO", "REMINDER", "INVITATION"];

async function skip(messageId: string, reason: string, guestId?: string | null, attention?: string) {
  await prisma.message.update({ where: { id: messageId }, data: { status: "SKIPPED", error: reason } });
  if (guestId && attention) {
    await prisma.guest.update({ where: { id: guestId }, data: { needsAttention: true, attentionReason: attention } });
  }
  if (guestId) {
    const msg = await prisma.message.findUnique({ where: { id: messageId }, select: { source: true } });
    if (msg?.source === "INVITATION") await prisma.guest.update({ where: { id: guestId }, data: { inviteStatus: "NOT_SENT" } });
  }
}

export async function sendQueuedMessage(job: Job): Promise<void> {
  const { messageId } = job.payload as { messageId: string };
  const msg = await prisma.message.findUnique({ where: { id: messageId }, include: { guest: true } });
  if (!msg || msg.status !== "QUEUED") return; // already handled – idempotent
  const guest = msg.guest;
  if (!guest) return skip(msg.id, "no_guest");

  const payload = msg.payload as unknown as OutboundPayload & { allowAfterOptOut?: boolean };
  const settings = await getSettings();
  const automated = AUTOMATED.includes(msg.source);

  if (guest.consentStatus === "OPTED_OUT" && !payload.allowAfterOptOut) return skip(msg.id, "opted_out");
  if (automated && settings.messagingPaused) throw new DeferError(60_000, "messaging_paused");
  if (msg.source === "AUTO" && guest.humanTakeover) return skip(msg.id, "human_takeover");

  if (payload.type === "template") {
    if (guest.consentStatus !== "GRANTED") return skip(msg.id, "no_consent", guest.id, "אין הסכמה לקבלת הודעות");
  } else if (!withinServiceWindow(guest.lastInboundAt)) {
    // Free-form messages are only allowed within 24h of the guest's last message.
    return skip(msg.id, "outside_24h_window", guest.id, "הודעה לא נשלחה: מחוץ לחלון 24 השעות (נדרשת תבנית)");
  }

  if (!(await tryConsume("messages", settings.dailyMessageLimit))) {
    throw new DeferError(60 * 60 * 1000, "daily_message_limit_reached");
  }

  try {
    const { waMessageId } = await getWhatsAppProvider().send(guest.phone, payload);
    await prisma.message.update({ where: { id: msg.id }, data: { status: "SENT", waMessageId, error: null } });
    if (msg.source === "INVITATION") {
      await prisma.guest.update({ where: { id: guest.id }, data: { inviteStatus: "SENT" } });
    }
  } catch (err) {
    if (err instanceof WhatsAppSendError) {
      if (err.retryable && job.attempts < job.maxAttempts) throw err;
      await prisma.message.update({ where: { id: msg.id }, data: { status: "FAILED", error: err.message.slice(0, 300) } });
      await prisma.guest.update({
        where: { id: guest.id },
        data: { needsAttention: true, attentionReason: "שליחת הודעה נכשלה", ...(msg.source === "INVITATION" ? { inviteStatus: "FAILED" } : {}) },
      });
      logger.warn("message send failed", { messageId: msg.id, code: String(err.code ?? "") });
      throw new PermanentJobError(err.message);
    }
    throw err;
  }
}
