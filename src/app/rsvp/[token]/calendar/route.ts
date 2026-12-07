/** "Add to calendar": an .ics file for the wedding, available only through a valid personal link. */
import { type NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { findGuestByToken, isWellFormedToken } from "@/lib/rsvp/links";
import { lookupBlocked, recordFailedLookup } from "@/lib/rsvp/guard";
import { buildIcs } from "@/lib/rsvp/time";
import { PREVIEW_TOKEN } from "@/lib/invitations";

export const dynamic = "force-dynamic";

function notFound() {
  return new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (token === PREVIEW_TOKEN) {
    if (!(await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value))) return notFound();
  } else {
    if (lookupBlocked(req.headers)) return new Response("Too many requests", { status: 429 });
    if (!isWellFormedToken(token) || !(await findGuestByToken(token))) {
      recordFailedLookup(req.headers);
      return notFound();
    }
  }
  const s = await getSettings();
  // The UID identifies the wedding, not the guest: re-importing updates the same calendar entry.
  const uid = createHash("sha256").update(`${s.weddingDate}|${s.brideName}|${s.groomName}`).digest("hex").slice(0, 16);
  const ics = buildIcs(s, uid);
  if (!ics) return notFound();
  return new Response(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="wedding.ics"',
      "Cache-Control": "private, no-store",
    },
  });
}
