/**
 * Outbound pipeline: queueOutbound() records the message + a send job in one
 * transaction (idempotent by key); sendQueuedMessage() runs in the worker and
 * enforces every messaging policy right before the provider call.
 */
import type { Job, MessageSource, Prisma } from "@/generated/prisma/client";
import { prisma, type Db } from "../db";
import { env, whatsappSendingEnabled } from "../env";
import { weddingIsOver } from "../rsvp/time";
import { logger } from "../logger";
import { getSettings } from "../settings";
import { refund, tryConsume } from "../usage";
import { DeferError, PermanentJobError, enqueueJob } from "../queue/queue";
import { whatsappErrorHint } from "./errors";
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
    campaignId?: string;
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
      // "mode" stamps where the message was created: simulator messages can never leave via the real API.
      payload: { ...args.payload, allowAfterOptOut: args.allowAfterOptOut ?? false, mode: env().WHATSAPP_MODE } as Prisma.InputJsonValue,
      status: "QUEUED",
      idempotencyKey: args.idempotencyKey,
      campaignId: args.campaignId,
    },
  });
  await enqueueJob(db, "send_message", { messageId: msg.id }, { idempotencyKey: `send:${msg.id}`, runAt: args.runAt });
  return { messageId: msg.id, created: true };
}

const AUTOMATED: MessageSource[] = ["AUTO", "REMINDER", "INVITATION", "CAMPAIGN"];

/**
 * How long a queued message stays worth sending. After a long outage (worker down, sending
 * disabled, budget exhausted for days) old messages are dropped instead of arriving out of
 * context: a reminder or bot reply from last week must never reach a guest today.
 */
export const MAX_QUEUE_AGE_MS: Partial<Record<MessageSource, number>> = {
  AUTO: 6 * 3_600_000,
  REMINDER: 12 * 3_600_000,
  INVITATION: 7 * 86_400_000,
  CAMPAIGN: 7 * 86_400_000,
  ADMIN: 24 * 3_600_000,
};

export function isStale(source: MessageSource, createdAt: Date, now = new Date()): boolean {
  const max = MAX_QUEUE_AGE_MS[source];
  return max !== undefined && now.getTime() - createdAt.getTime() > max;
}

/** Mark a message as not sent by policy. A skipped invitation puts the guest back to "not invited". */
async function skip(messageId: string, reason: string, _guestId?: string | null, attention?: string) {
  const msg = await prisma.message.update({
    where: { id: messageId },
    data: { status: "SKIPPED", error: reason },
    select: { guestId: true, source: true },
  });
  if (!msg.guestId) return;
  const data: Prisma.GuestUpdateInput = {};
  if (attention) Object.assign(data, { needsAttention: true, attentionReason: attention });
  if (msg.source === "INVITATION") Object.assign(data, { inviteStatus: "NOT_SENT", invitedAt: null });
  if (Object.keys(data).length) await prisma.guest.update({ where: { id: msg.guestId }, data });
}

async function markFailed(msg: { id: string; source: MessageSource }, guestId: string, error: string, reason: string) {
  await prisma.message.update({ where: { id: msg.id }, data: { status: "FAILED", error: error.slice(0, 300) } });
  await prisma.guest.update({
    where: { id: guestId },
    data: { needsAttention: true, attentionReason: reason, ...(msg.source === "INVITATION" ? { inviteStatus: "FAILED" } : {}) },
  });
}

export async function sendQueuedMessage(job: Job): Promise<void> {
  const { messageId } = job.payload as { messageId: string };
  const msg = await prisma.message.findUnique({ where: { id: messageId }, include: { guest: true } });
  if (!msg) return;
  const guest = msg.guest;
  if (msg.status === "SENDING") {
    // A previous attempt crashed during the provider call: the message may or may not have
    // gone out. Never resend blindly (no duplicate invitations) – let the admin decide.
    if (guest) await markFailed(msg, guest.id, "send_interrupted", "שליחה נקטעה – לא ידוע אם ההודעה הגיעה. בדקו בשיחה ושלחו שוב אם צריך");
    logger.warn("send interrupted – not retried", { messageId: msg.id });
    return;
  }
  if (msg.status !== "QUEUED") return; // already handled – idempotent
  if (!guest) return skip(msg.id, "no_guest");

  const payload = msg.payload as unknown as OutboundPayload & { allowAfterOptOut?: boolean; mode?: string };
  const settings = await getSettings();
  const automated = AUTOMATED.includes(msg.source);
  const mode = env().WHATSAPP_MODE;

  if (isStale(msg.source, msg.createdAt)) return skip(msg.id, "stale");
  if (automated && msg.source !== "AUTO" && weddingIsOver(settings.weddingDate)) return skip(msg.id, "wedding_over");
  if (!whatsappSendingEnabled()) throw new DeferError(10 * 60_000, "whatsapp_sending_disabled");

  if (mode === "cloud") {
    if (payload.mode !== "cloud") return skip(msg.id, "created_in_simulator");
    if (settings.testModeEnabled && !settings.testRecipients.includes(guest.phone)) return skip(msg.id, "test_mode");
  }

  if (guest.consentStatus === "OPTED_OUT" && !payload.allowAfterOptOut) return skip(msg.id, "opted_out");
  if (automated && settings.messagingPaused) throw new DeferError(60_000, "messaging_paused");
  if (msg.source === "AUTO" && guest.humanTakeover) return skip(msg.id, "human_takeover");

  if (payload.type === "template") {
    if (guest.consentStatus !== "GRANTED") return skip(msg.id, "no_consent", guest.id, "אין הסכמה לקבלת הודעות");
  } else if (!withinServiceWindow(guest.lastInboundAt)) {
    // Free-form messages are only allowed within 24h of the guest's last message.
    return skip(msg.id, "outside_24h_window", guest.id, "הודעה לא נשלחה: מחוץ לחלון 24 השעות (נדרשת תבנית)");
  }

  // Business-initiated templates and in-window replies have separate daily budgets, so a busy
  // invitation day can never leave a guest in the middle of a conversation without an answer.
  const budget = payload.type === "template" ? ("messages" as const) : ("replies" as const);
  const limit = budget === "messages" ? settings.dailyMessageLimit : settings.dailyReplyLimit;
  if (!(await tryConsume(budget, limit))) {
    throw new DeferError(60 * 60 * 1000, budget === "messages" ? "daily_message_limit_reached" : "daily_reply_limit_reached");
  }

  // At-most-once: claim the message before calling the provider.
  const claimed = await prisma.message.updateMany({ where: { id: msg.id, status: "QUEUED" }, data: { status: "SENDING" } });
  if (claimed.count === 0) {
    await refund(budget);
    return;
  }

  try {
    const { waMessageId } = await getWhatsAppProvider().send(guest.phone, payload);
    await prisma.message.update({ where: { id: msg.id }, data: { status: "SENT", waMessageId, error: null } });
    if (msg.source === "INVITATION") {
      await prisma.guest.update({ where: { id: guest.id }, data: { inviteStatus: "SENT" } });
    }
  } catch (err) {
    if (err instanceof WhatsAppSendError) {
      if (err.retryable && job.attempts < job.maxAttempts) {
        // The provider rejected the request, so nothing was sent: safe to retry later.
        await prisma.message.update({ where: { id: msg.id }, data: { status: "QUEUED" } });
        await refund(budget);
        throw err;
      }
      await markFailed(msg, guest.id, err.message, `שליחה נכשלה: ${whatsappErrorHint(err.code)}`);
      logger.warn("message send failed", { messageId: msg.id, code: String(err.code ?? "") });
      throw new PermanentJobError(err.message);
    }
    throw err; // unexpected error: message stays SENDING and will be reported, never resent
  }
}
