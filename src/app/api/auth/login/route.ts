import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createSessionToken, SESSION_COOKIE, sessionCookieOptions, verifyAdminPassword } from "@/lib/auth";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { audit } from "@/lib/audit";

const Body = z.object({ password: z.string().max(200) });

export async function POST(req: NextRequest) {
  const ip = clientIp(req.headers);
  const rl = rateLimit(`login:${ip}`, 10, 15 * 60_000);
  if (!rl.ok) {
    return NextResponse.json({ error: "יותר מדי ניסיונות התחברות. נסו שוב מאוחר יותר." }, { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } });
  }
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success || !(await verifyAdminPassword(parsed.data.password))) {
    await audit("auth.login_failed", { actor: "admin" });
    return NextResponse.json({ error: "סיסמה שגויה" }, { status: 401 });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, await createSessionToken(), sessionCookieOptions);
  await audit("auth.login", { actor: "admin" });
  return res;
}
