/**
 * Worker handler for one inbound guest message.
 *
 *   inbound message ─► NLU (rules | Claude, JSON only) ─► decide() (pure)
 *                   ─► one DB transaction: guest + state + audit + queued replies
 *
 * The guest row is locked (SELECT … FOR UPDATE) so concurrent messages from
 * the same guest are applied one at a time against the latest state.
 */
import type { Job, Prisma } from "@/generated/prisma/client";
import { prisma } from "../db";
import { audit } from "../audit";
import { getSettings } from "../settings";
import { DeferError } from "../queue/queue";
import { queueOutbound } from "../whatsapp/outbound";
import type { OutboundPayload } from "../whatsapp/types";
import { decide, type EngineInput } from "./engine";
import { interpret } from "./nlu";
import { guestContext, readState, weddingContext } from "./context";
import type { Reply } from "./types";

export function replyToPayload(r: Reply): OutboundPayload {
  return r.kind === "buttons" ? { type: "buttons", text: r.text, buttons: r.buttons } : { type: "text", text: r.text };
}

export async function processInbound(job: Job): Promise<void> {
  const { messageId } = job.payload as { messageId: string };
  const msg = await prisma.message.findUnique({ where: { id: messageId } });
  if (!msg || msg.processedAt) return;

  if (!msg.guestId) {
    await prisma.message.update({ where: { id: msg.id }, data: { processedAt: new Date() } });
    await audit("inbound.unknown_sender", { actor: "worker", entityType: "Message", entityId: msg.id });
    return;
  }

  const settings = await getSettings();
  const guest0 = await prisma.guest.findUnique({ where: { id: msg.guestId } });
  if (!guest0) return;

  const receivedAt = msg.createdAt;
  const baseGuestUpdate: Prisma.GuestUpdateInput = {
    lastInboundAt: guest0.lastInboundAt && guest0.lastInboundAt > receivedAt ? guest0.lastInboundAt : receivedAt,
    lastResponseAt: receivedAt,
    lastResponseText: msg.body.slice(0, 500),
  };

  const markProcessed = async (extra: Prisma.GuestUpdateInput = {}, meta: Record<string, string> = {}) => {
    await prisma.$transaction([
      prisma.guest.update({ where: { id: guest0.id }, data: { ...baseGuestUpdate, ...extra } }),
      prisma.message.update({ where: { id: msg.id }, data: { processedAt: new Date(), payload: { ...(msg.payload as object), ...meta } } }),
    ]);
  };

  if (guest0.consentStatus === "OPTED_OUT") return markProcessed({}, { skipped: "opted_out" });
  if (guest0.humanTakeover) {
    return markProcessed({ needsAttention: true, attentionReason: "הודעה חדשה בשיחה בטיפול ידני" }, { skipped: "human_takeover" });
  }
  if (settings.messagingPaused) throw new DeferError(60_000, "messaging_paused");

  // Loop / cost protection: cap automatic replies per guest per 24h.
  const recentAuto = await prisma.message.count({
    where: { guestId: guest0.id, direction: "OUTBOUND", source: "AUTO", createdAt: { gte: new Date(Date.now() - 86_400_000) } },
  });
  if (recentAuto >= settings.maxAutoRepliesPerDay) {
    return markProcessed({ needsAttention: true, attentionReason: "הגיע למכסת תשובות אוטומטיות יומית" }, { skipped: "auto_reply_cap" });
  }

  const stateBefore = readState(guest0);
  const buttonId = (msg.payload as { buttonId?: string } | null)?.buttonId;
  let input: EngineInput;
  let nluSource = "button";
  if (msg.kind === "button_reply" && buttonId) {
    input = { type: "button", buttonId };
  } else if (msg.kind === "text") {
    const nlu = await interpret(msg.body, stateBefore.stage, settings.dailyAiCallLimit);
    input = { type: "text", interpretation: nlu.interpretation };
    nluSource = nlu.source;
  } else {
    input = { type: "text", interpretation: { intent: "other", adults: null, children: null, total: null, bare_number: null, ambiguous: true } };
    nluSource = "unsupported";
  }

  const wedding = weddingContext(settings);

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Guest" WHERE id = ${guest0.id} FOR UPDATE`;
    const guest = await tx.guest.findUniqueOrThrow({ where: { id: guest0.id } });
    const fresh = await tx.message.findUniqueOrThrow({ where: { id: msg.id } });
    if (fresh.processedAt) return; // processed concurrently

    const decision = decide(readState(guest), guestContext(guest), wedding, input);

    await tx.guest.update({
      where: { id: guest.id },
      data: {
        ...baseGuestUpdate,
        ...decision.guestUpdate,
        conversationState: decision.state,
        ...(decision.guestUpdate.consentStatus === "OPTED_OUT" ? { consentSource: "guest_request", consentAt: new Date() } : {}),
        ...(decision.attention ? { needsAttention: true, attentionReason: decision.attention } : {}),
      },
    });
    await tx.message.update({
      where: { id: msg.id },
      data: {
        processedAt: new Date(),
        payload: {
          ...(msg.payload as object),
          nlu: nluSource,
          intent: input.type === "text" ? input.interpretation.intent : `button:${input.buttonId}`,
          event: decision.event,
        },
      },
    });
    for (const [i, reply] of decision.replies.entries()) {
      await queueOutbound(tx, {
        guestId: guest.id,
        source: "AUTO",
        payload: replyToPayload(reply),
        idempotencyKey: `reply:${msg.id}:${i}`,
        allowAfterOptOut: decision.event === "guest.opted_out",
      });
    }
    await audit(
      `conversation.${decision.event}`,
      {
        actor: "guest",
        entityType: "Guest",
        entityId: guest.id,
        details: { from: readState(guest).stage, to: decision.state.stage, nlu: nluSource, replies: decision.replies.length },
      },
      tx,
    );
  });
}
