/**
 * WhatsApp Cloud API webhook.
 *  GET  – verification handshake (hub.challenge)
 *  POST – messages & statuses. Signature (X-Hub-Signature-256) is verified on
 *         the raw body; payloads are stored idempotently and processed by the worker.
 */
import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { recordSystemState } from "@/lib/system-state";
import { processWebhookPayload, verifySignature } from "@/lib/whatsapp/webhook";

export const dynamic = "force-dynamic";

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const token = env().WHATSAPP_VERIFY_TOKEN;
  if (p.get("hub.mode") === "subscribe" && token && safeEqual(p.get("hub.verify_token") ?? "", token)) {
    return new NextResponse(p.get("hub.challenge") ?? "", { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

export async function POST(req: NextRequest) {
  if (Number(req.headers.get("content-length") ?? 0) > 1_000_000) return new NextResponse("Payload Too Large", { status: 413 });
  const raw = await req.text();
  if (raw.length > 1_000_000) return new NextResponse("Payload Too Large", { status: 413 });
  if (!verifySignature(raw, req.headers.get("x-hub-signature-256"), env().WHATSAPP_APP_SECRET)) {
    // Only unauthenticated traffic is throttled – genuine (signed) Meta deliveries are never rejected.
    const rl = rateLimit(`webhook-bad:${clientIp(req.headers)}`, 60, 60_000);
    if (!rl.ok) return new NextResponse("Too Many Requests", { status: 429 });
    logger.warn("webhook signature verification failed");
    return new NextResponse("Invalid signature", { status: 401 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new NextResponse("Bad Request", { status: 400 });
  }
  try {
    const result = await processWebhookPayload(body);
    await recordSystemState("last_webhook", { at: new Date().toISOString(), inbound: result.inbound, statuses: result.statuses }).catch(() => {});
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    // 500 makes Meta retry later; storage is idempotent so retries are safe.
    logger.error("webhook processing failed", { error: (err as Error).message });
    return new NextResponse("Error", { status: 500 });
  }
}
