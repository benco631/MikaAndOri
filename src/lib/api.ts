import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";
import { SESSION_COOKIE, verifySessionToken } from "./auth";
import { clientIp, rateLimit } from "./rate-limit";
import { logger } from "./logger";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function jsonError(status: number, error: string) {
  return NextResponse.json({ error }, { status });
}

/** Reject cross-site state-changing requests (defence in depth on top of SameSite=strict cookies). */
function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // non-browser clients (curl) – still need the session cookie
  try {
    return new URL(origin).host === (req.headers.get("x-forwarded-host") ?? req.headers.get("host"));
  } catch {
    return false;
  }
}

type Ctx<P> = { params: Promise<P> };

/**
 * Wrap an admin API handler: session check, same-origin check for mutations,
 * per-IP rate limit, and uniform error handling (no stack traces / PII to clients).
 */
export function adminRoute<P = Record<string, never>>(
  handler: (req: NextRequest, params: P) => Promise<Response>,
  opts: { limit?: number } = {},
) {
  return async (req: NextRequest, ctx: Ctx<P>): Promise<Response> => {
    const ip = clientIp(req.headers);
    // A global per-client budget, plus a separate stricter budget for sensitive routes
    // (a shared bucket would let ordinary browsing exhaust e.g. the 5/min test-message limit).
    const global = rateLimit(`admin:${ip}`, 600, 60_000);
    const route = opts.limit ? rateLimit(`admin:${ip}:${req.method}:${req.nextUrl.pathname}`, opts.limit, 60_000) : global;
    const rl = !global.ok ? global : route;
    if (!rl.ok) return NextResponse.json({ error: "יותר מדי בקשות, נסו שוב בעוד רגע" }, { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } });

    if (!(await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value))) return jsonError(401, "נדרשת התחברות");
    if (req.method !== "GET" && req.method !== "HEAD" && !sameOrigin(req)) return jsonError(403, "בקשה ממקור לא מורשה");

    try {
      return await handler(req, ctx ? await ctx.params : ({} as P));
    } catch (err) {
      if (err instanceof HttpError) return jsonError(err.status, err.message);
      if (err instanceof ZodError) {
        return NextResponse.json({ error: "קלט לא תקין", issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }, { status: 400 });
      }
      logger.error("api error", { path: req.nextUrl.pathname, error: (err as Error).message });
      return jsonError(500, "שגיאת שרת");
    }
  };
}

export async function readJson(req: NextRequest, maxBytes = 100_000): Promise<unknown> {
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, "בקשה גדולה מדי");
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new HttpError(400, "JSON לא תקין");
  }
}
