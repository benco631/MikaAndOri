/**
 * WhatsApp webhook handling: signature verification, parsing, idempotent
 * storage of inbound messages and delivery statuses.
 *
 * The HTTP route only verifies + stores + enqueues and returns 200 quickly;
 * the conversation engine runs in the worker (process_inbound job).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { prisma, type Tx } from "../db";
import { logger } from "../logger";
import { fromWhatsAppId } from "../phone";
import { enqueueJob } from "../queue/queue";

export function verifySignature(rawBody: string, signatureHeader: string | null, appSecret: string): boolean {
  if (!signatureHeader || !appSecret) return false;
  const expected = "sha256=" + createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(signatureHeader);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const MessageSchema = z
  .object({
    from: z.string().max(20),
    id: z.string().max(256),
    timestamp: z.string().optional(),
    type: z.string().max(40),
    text: z.object({ body: z.string() }).optional(),
    interactive: z
      .object({
        type: z.string(),
        button_reply: z.object({ id: z.string(), title: z.string() }).optional(),
        list_reply: z.object({ id: z.string(), title: z.string() }).optional(),
      })
      .optional(),
    button: z.object({ payload: z.string().optional(), text: z.string().optional() }).optional(),
  })
  .passthrough();

const StatusSchema = z
  .object({
    id: z.string().max(256),
    status: z.enum(["sent", "delivered", "read", "failed", "deleted", "warning"]).or(z.string()),
    recipient_id: z.string().optional(),
    errors: z.array(z.object({ code: z.number().optional(), title: z.string().optional() })).optional(),
  })
  .passthrough();

const PayloadSchema = z.object({
  object: z.string(),
  entry: z.array(
    z.object({
      changes: z.array(
        z.object({
          field: z.string().optional(),
          value: z
            .object({
              messages: z.array(MessageSchema).optional(),
              statuses: z.array(StatusSchema).optional(),
            })
            .passthrough(),
        }),
      ),
    }),
  ),
});

export type WebhookResult = { inbound: number; duplicates: number; statuses: number; ignored: number };

/** Normalized content of an inbound message. */
export function extractInbound(m: z.infer<typeof MessageSchema>): { kind: string; body: string; buttonId?: string } {
  const clean = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").slice(0, 2000);
  if (m.type === "text" && m.text) return { kind: "text", body: clean(m.text.body) };
  if (m.type === "interactive" && m.interactive?.button_reply)
    return { kind: "button_reply", body: clean(m.interactive.button_reply.title), buttonId: m.interactive.button_reply.id.slice(0, 64) };
  if (m.type === "interactive" && m.interactive?.list_reply)
    return { kind: "button_reply", body: clean(m.interactive.list_reply.title), buttonId: m.interactive.list_reply.id.slice(0, 64) };
  if (m.type === "button" && m.button)
    return { kind: "button_reply", body: clean(m.button.text ?? ""), buttonId: (m.button.payload ?? "").slice(0, 64) };
  return { kind: "unsupported", body: `[${m.type.slice(0, 20)}]` };
}

const STATUS_RANK: Record<string, number> = { QUEUED: 0, SENT: 1, DELIVERED: 2, READ: 3 };
const MAP_STATUS: Record<string, "SENT" | "DELIVERED" | "READ" | "FAILED"> = {
  sent: "SENT",
  delivered: "DELIVERED",
  read: "READ",
  failed: "FAILED",
};

export async function processWebhookPayload(body: unknown): Promise<WebhookResult> {
  const result: WebhookResult = { inbound: 0, duplicates: 0, statuses: 0, ignored: 0 };
  const parsed = PayloadSchema.safeParse(body);
  if (!parsed.success || parsed.data.object !== "whatsapp_business_account") {
    result.ignored++;
    return result;
  }

  for (const entry of parsed.data.entry) {
    for (const change of entry.changes) {
      for (const m of change.value.messages ?? []) {
        const phone = fromWhatsAppId(m.from);
        const guest = await prisma.guest.findUnique({ where: { phone }, select: { id: true } });
        const content = extractInbound(m);
        try {
          // Message + its processing job are stored atomically: a crash can never leave an unprocessed message.
          await prisma.$transaction(async (tx) => {
          const msg = await tx.message.create({
            data: {
              guestId: guest?.id ?? null,
              phone: guest ? null : phone,
              direction: "INBOUND",
              source: "GUEST",
              kind: content.kind,
              body: content.body,
              payload: content.buttonId ? { buttonId: content.buttonId } : undefined,
              status: "RECEIVED",
              waMessageId: m.id,
            },
          });
          await enqueueJob(tx, "process_inbound", { messageId: msg.id }, { idempotencyKey: `inbound:${m.id}` });
          });
          result.inbound++;
        } catch (err) {
          if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
            result.duplicates++; // Meta retries webhooks – same wamid is processed once
            continue;
          }
          throw err;
        }
      }

      for (const s of change.value.statuses ?? []) {
        const mapped = MAP_STATUS[s.status];
        if (!mapped) {
          result.ignored++;
          continue;
        }
        try {
          await prisma.$transaction(async (tx) => {
            await tx.webhookEvent.create({ data: { id: `status:${s.id}:${s.status}` } });
            await applyStatus(tx, s.id, mapped, s.errors?.[0]);
          });
        } catch (err) {
          if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
            result.duplicates++;
            continue;
          }
          throw err;
        }
        result.statuses++;
      }
    }
  }
  return result;
}

async function applyStatus(db: Tx, waMessageId: string, status: "SENT" | "DELIVERED" | "READ" | "FAILED", error?: { code?: number; title?: string }) {
  const msg = await db.message.findUnique({ where: { waMessageId } });
  if (!msg) {
    logger.debug("status for unknown message", { waMessageId });
    return;
  }
  const current = msg.status;
  // Statuses can arrive out of order – never downgrade (read → delivered). A delivery/read receipt is
  // proof the guest got the message, so it wins over "failed" in either order; "sent" never
  // overrides a failure.
  if (status === "FAILED") {
    if (current === "DELIVERED" || current === "READ") return;
  } else if (current === "FAILED") {
    if (status === "SENT") return;
  } else if ((STATUS_RANK[current] ?? 0) >= STATUS_RANK[status]) {
    return;
  }
  await db.message.update({
    where: { id: msg.id },
    data: { status, error: status === "FAILED" ? `${error?.code ?? ""} ${error?.title ?? "delivery failed"}`.trim().slice(0, 300) : null },
  });
  if (msg.guestId && msg.source === "INVITATION") {
    await db.guest.update({ where: { id: msg.guestId }, data: { inviteStatus: status } });
  }
  if (msg.guestId && status === "FAILED") {
    await db.guest.update({ where: { id: msg.guestId }, data: { needsAttention: true, attentionReason: "שליחת הודעה נכשלה" } });
  }
}
