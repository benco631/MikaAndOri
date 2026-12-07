/**
 * Worker handler for one inbound guest message.
 *
 *   inbound message ─► NLU (rules | Claude, JSON only) ─► decide() (pure)
 *                   ─► one DB transaction: guest + state + audit + queued replies
 *
 * The guest row is locked (SELECT … FOR UPDATE) so concurrent messages from
 * the same guest are applied one at a time against the latest state.
 */
import type { Guest, Job, Prisma } from "@/generated/prisma/client";
import { prisma } from "../db";
import { audit } from "../audit";
import { getSettings, type Settings } from "../settings";
import { rsvpUrl } from "../rsvp/links";
import { M } from "./messages";
import { interpretWithRules } from "./nlu-rules";
import { initialState } from "./types";
import { firstName } from "./context";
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

/** Intents where the guest is answering the RSVP question – they get their link, the couple isn't bothered. */
const RSVP_INTENTS = new Set(["attending", "not_attending", "undecided", "provide_numbers", "affirmative", "negative", "button"]);

function localDay(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: process.env.APP_TIMEZONE || "Asia/Jerusalem" }).format(d);
}

/**
 * Website flow (default): WhatsApp is only the delivery channel. Uses the deterministic local
 * rule parser – no AI service is ever called here.
 *  - "stop / remove me" → opted out + one acknowledgement (always honoured);
 *  - thanks / greetings → stored, no reply;
 *  - RSVP-like answers → the personal RSVP link, at most once per guest per day;
 *  - questions / anything else → the link as well, and the conversation is flagged for the couple.
 */
async function handleWebsiteFlowInbound(
  msg: { id: string; kind: string; body: string; payload: unknown; createdAt: Date },
  guest: Guest,
  settings: Settings,
  baseGuestUpdate: Prisma.GuestUpdateInput,
) {
  const interp = msg.kind === "text" ? interpretWithRules(msg.body) : null;
  const intent = interp?.intent ?? (msg.kind === "button_reply" ? "button" : "other");
  const optOut = intent === "opt_out";
  const quiet = intent === "greeting_or_thanks";
  const flag = !optOut && !quiet && !RSVP_INTENTS.has(intent);
  const replies: { payload: OutboundPayload; key: string; allowAfterOptOut?: boolean }[] = [];

  if (optOut) {
    replies.push({ payload: { type: "text", text: M.optedOut().text }, key: `reply:${msg.id}:0`, allowAfterOptOut: true });
  } else if (!quiet && guest.rsvpToken) {
    const name = firstName(guest.fullName);
    replies.push({
      payload: {
        type: "text",
        text: `היי ${name} 😊\nלאישור הגעה, עדכון הפרטים וכל המידע על האירוע – זה הקישור האישי שלך:\n${rsvpUrl(guest.rsvpToken)}`,
      },
      key: `linkreply:${guest.id}:${localDay(msg.createdAt)}`,
    });
  }

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Guest" WHERE id = ${guest.id} FOR UPDATE`;
    const fresh = await tx.message.findUniqueOrThrow({ where: { id: msg.id } });
    if (fresh.processedAt) return;
    await tx.guest.update({
      where: { id: guest.id },
      data: {
        ...baseGuestUpdate,
        ...(optOut ? { consentStatus: "OPTED_OUT", consentSource: "guest_request", consentAt: new Date(), conversationState: initialState("opted_out") } : {}),
        ...(flag ? { needsAttention: true, attentionReason: guest.rsvpToken ? "הודעה חדשה מהאורח/ת בוואטסאפ" : "האורח/ת כתב/ה בוואטסאפ ואין לו/ה קישור פעיל" } : {}),
      },
    });
    await tx.message.update({
      where: { id: msg.id },
      data: { processedAt: new Date(), payload: { ...((msg.payload as object) ?? {}), nlu: "rules", intent, flow: "website" } },
    });
    for (const r of replies) {
      await queueOutbound(tx, { guestId: guest.id, source: "AUTO", payload: r.payload, idempotencyKey: r.key, allowAfterOptOut: r.allowAfterOptOut });
    }
    await audit(optOut ? "conversation.guest.opted_out" : "website.inbound", {
      actor: "guest",
      entityType: "Guest",
      entityId: guest.id,
      details: { intent, flagged: flag, replies: replies.length },
    }, tx);
  });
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

  if (settings.guestFlow !== "chatbot") {
    await handleWebsiteFlowInbound(msg, guest0, settings, baseGuestUpdate);
    return;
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
        ...(decision.guestUpdate.rsvpStatus
          ? { rsvpSource: "whatsapp", rsvpFirstSubmittedAt: guest.rsvpFirstSubmittedAt ?? new Date(), rsvpLastSubmittedAt: new Date(), rsvpSubmissionCount: { increment: 1 } }
          : {}),
      },
    });
    if (decision.guestUpdate.rsvpStatus) {
      await tx.rsvpResponse.create({
        data: {
          guestId: guest.id,
          phase: "FINAL",
          status: decision.guestUpdate.rsvpStatus,
          adults: decision.guestUpdate.adults ?? null,
          children: decision.guestUpdate.children ?? null,
          source: "whatsapp",
        },
      });
    }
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
