/** Simulate a delivery status webhook (e.g. a failed delivery) for an outbound message. */
import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute, HttpError, readJson } from "@/lib/api";
import { prisma } from "@/lib/db";
import { assertSimulatorMode } from "@/lib/simulator-api";
import { processWebhookPayload } from "@/lib/whatsapp/webhook";
import { buildStatusPayload } from "@/lib/whatsapp/simulator";

const Body = z.object({ messageId: z.string().max(40), status: z.enum(["delivered", "read", "failed"]) });

export const POST = adminRoute(async (req) => {
  assertSimulatorMode();
  const { messageId, status } = Body.parse(await readJson(req));
  const msg = await prisma.message.findUnique({ where: { id: messageId }, include: { guest: true } });
  if (!msg || msg.direction !== "OUTBOUND" || !msg.guest) throw new HttpError(404, "הודעה לא נמצאה");
  if (!msg.waMessageId) throw new HttpError(409, "ההודעה עוד לא נשלחה");
  const result = await processWebhookPayload(buildStatusPayload(msg.waMessageId, msg.guest.phone, status));
  return NextResponse.json({ result });
});
