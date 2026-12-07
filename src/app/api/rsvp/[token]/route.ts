/**
 * Public RSVP submission. Authenticated only by the personal link token in the path.
 * Same-origin JSON only, size-capped and rate-limited; all validation happens in submitRsvp().
 */
import { NextResponse, type NextRequest } from "next/server";
import { logger } from "@/lib/logger";
import { isWellFormedToken } from "@/lib/rsvp/links";
import { RsvpError, submitRsvp } from "@/lib/rsvp/service";
import { lookupBlocked, recordFailedLookup, submitAllowed } from "@/lib/rsvp/guard";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

function err(status: number, error: string, code: string, headers: Record<string, string> = {}) {
  return NextResponse.json({ error, code }, { status, headers: { ...NO_STORE, ...headers } });
}

function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === (req.headers.get("x-forwarded-host") ?? req.headers.get("host"));
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!sameOrigin(req)) return err(403, "בקשה ממקור לא מורשה", "origin");
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) return err(415, "סוג בקשה לא נתמך", "content_type");
  if (lookupBlocked(req.headers)) return err(429, "יותר מדי ניסיונות. נסו שוב מאוחר יותר.", "rate_limited", { "Retry-After": "600" });
  if (!isWellFormedToken(token)) {
    recordFailedLookup(req.headers);
    return err(404, "הקישור אינו תקף", "invalid_link");
  }
  const rl = submitAllowed(req.headers, token);
  if (!rl.ok) return err(429, "יותר מדי בקשות, נסו שוב בעוד רגע", "rate_limited", { "Retry-After": String(rl.retryAfterSec) });

  const text = await req.text();
  if (text.length > 8_000) return err(413, "בקשה גדולה מדי", "too_large");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return err(400, "הפרטים שנשלחו אינם תקינים", "invalid_input");
  }

  try {
    const { view, duplicate } = await submitRsvp(token, body);
    return NextResponse.json({ ok: true, duplicate, guest: view.guest }, { headers: NO_STORE });
  } catch (e) {
    if (e instanceof RsvpError) {
      if (e.code === "invalid_link") recordFailedLookup(req.headers);
      return err(e.status, e.message, e.code);
    }
    logger.error("rsvp submit failed", { error: (e as Error).message });
    return err(500, "משהו השתבש. נסו שוב בעוד רגע.", "server_error");
  }
}
