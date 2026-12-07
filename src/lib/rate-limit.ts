/**
 * In-memory sliding-window rate limiter (per process). Sufficient for a single
 * web instance; for multiple instances put a shared limiter (e.g. at the
 * reverse proxy) in front – see ARCHITECTURE.md.
 */
type Bucket = { hits: number[] };
const buckets = new Map<string, Bucket>();

export function rateLimit(key: string, limit: number, windowMs: number): { ok: boolean; retryAfterSec: number } {
  const now = Date.now();
  const b = buckets.get(key) ?? { hits: [] };
  b.hits = b.hits.filter((t) => now - t < windowMs);
  if (b.hits.length >= limit) {
    buckets.set(key, b);
    return { ok: false, retryAfterSec: Math.ceil((windowMs - (now - b.hits[0])) / 1000) };
  }
  b.hits.push(now);
  buckets.set(key, b);
  if (buckets.size > 10000) {
    for (const [k, v] of buckets) if (v.hits.every((t) => now - t >= windowMs)) buckets.delete(k);
  }
  return { ok: true, retryAfterSec: 0 };
}

/**
 * Client address for rate limiting. X-Forwarded-For is attacker-controlled unless a trusted
 * reverse proxy appends to it, so it is only used with TRUST_PROXY=yes – and then the
 * right-most entry (added by our proxy) is taken, never the spoofable left-most one.
 * Without a trusted proxy all clients share one bucket, which still caps brute force.
 */
/** Is the key over its limit? (Does not record a hit.) */
export function isRateLimited(key: string, limit: number, windowMs: number): { limited: boolean; retryAfterSec: number } {
  const now = Date.now();
  const hits = (buckets.get(key)?.hits ?? []).filter((t) => now - t < windowMs);
  if (hits.length < limit) return { limited: false, retryAfterSec: 0 };
  return { limited: true, retryAfterSec: Math.ceil((windowMs - (now - hits[0])) / 1000) };
}

/** Record one hit (e.g. a failed login) without checking. */
export function recordHit(key: string) {
  const b = buckets.get(key) ?? { hits: [] };
  b.hits.push(Date.now());
  buckets.set(key, b);
}

export function clientIp(headers: Headers): string {
  if (process.env.TRUST_PROXY !== "yes") return "direct";
  const xff = headers.get("x-forwarded-for")?.split(",").map((s) => s.trim()).filter(Boolean);
  return xff?.at(-1) || headers.get("x-real-ip") || "direct";
}

export function resetRateLimits() {
  buckets.clear();
}
