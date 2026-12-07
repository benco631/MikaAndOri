/**
 * Simulate a guest sending a WhatsApp message. Builds a Meta-shaped webhook
 * payload, signs it with the app secret and runs it through the exact same
 * verification + processing path as a real webhook.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute, HttpError, readJson } from "@/lib/api";
import { env } from "@/lib/env";
import { normalizePhone } from "@/lib/phone";
import { assertSimulatorMode } from "@/lib/simulator-api";
import { drainQueue } from "@/lib/queue/handlers";
import { processWebhookPayload, verifySignature } from "@/lib/whatsapp/webhook";
import { buildInboundButtonPayload, buildInboundTemplateButtonPayload, buildInboundTextPayload, signPayload } from "@/lib/whatsapp/simulator";

const Body = z.object({
  phone: z.string().max(30),
  text: z.string().max(2000).optional(),
  buttonId: z.string().max(64).optional(),
  buttonTitle: z.string().max(40).optional(),
  /** Buttons on template messages arrive as type "button" rather than "interactive". */
  templateButton: z.boolean().optional(),
  /** Deliver the same webhook twice, as Meta sometimes does. */
  duplicate: z.boolean().optional(),
});

export const POST = adminRoute(async (req) => {
  assertSimulatorMode();
  const body = Body.parse(await readJson(req));
  const phone = normalizePhone(body.phone);
  if (!phone.ok) throw new HttpError(400, phone.error);

  let payload;
  if (body.buttonId) {
    payload = body.templateButton
      ? buildInboundTemplateButtonPayload(phone.e164, body.buttonId, body.buttonTitle ?? body.buttonId)
      : buildInboundButtonPayload(phone.e164, body.buttonId, body.buttonTitle ?? body.buttonId);
  } else if (body.text?.trim()) {
    payload = buildInboundTextPayload(phone.e164, body.text);
  } else {
    throw new HttpError(400, "חסר טקסט או כפתור");
  }

  const raw = JSON.stringify(payload);
  const secret = env().WHATSAPP_APP_SECRET;
  const signature = signPayload(raw, secret);
  if (!verifySignature(raw, signature, secret)) throw new HttpError(500, "signature mismatch");

  const results = [await processWebhookPayload(JSON.parse(raw))];
  if (body.duplicate) results.push(await processWebhookPayload(JSON.parse(raw)));
  await drainQueue("simulator", 5);
  return NextResponse.json({ results });
}, { limit: 600 });
