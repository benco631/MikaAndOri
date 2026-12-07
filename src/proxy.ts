/**
 * Request gate: every page and API route requires an admin session, except
 * login, the WhatsApp webhook (authenticated by its HMAC signature), the
 * health check and public media. API handlers re-check the session too.
 */
import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth";

const PUBLIC = [/^\/login$/, /^\/api\/auth\/login$/, /^\/api\/webhooks\/whatsapp$/, /^\/api\/health$/, /^\/api\/media\/[^/]+$/];

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.some((r) => r.test(pathname))) return NextResponse.next();

  const ok = await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value);
  if (ok) return NextResponse.next();

  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "נדרשת התחברות" }, { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
