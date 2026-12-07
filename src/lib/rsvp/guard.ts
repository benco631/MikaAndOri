/**
 * Abuse protection for the public RSVP routes.
 *
 * Tokens carry ≥128 random bits, so guessing is infeasible; these limits keep scanners from
 * costing database work and keep one client from hammering the submit endpoint:
 *  - failed link lookups: 30 per 10 minutes per client, then every lookup from that client is
 *    refused for the rest of the window (no database access);
 *  - submissions: 60 per minute per client and 10 per minute per link.
 * The client address is only taken from X-Forwarded-For with TRUST_PROXY=yes (see rate-limit.ts).
 */
import { clientIp, isRateLimited, rateLimit, recordHit } from "../rate-limit";

const MISS_LIMIT = 30;
const MISS_WINDOW_MS = 10 * 60_000;

export function lookupBlocked(headers: Headers): boolean {
  return isRateLimited(`rsvp-miss:${clientIp(headers)}`, MISS_LIMIT, MISS_WINDOW_MS).limited;
}

export function recordFailedLookup(headers: Headers) {
  recordHit(`rsvp-miss:${clientIp(headers)}`);
}

export function submitAllowed(headers: Headers, token: string): { ok: boolean; retryAfterSec: number } {
  const ip = rateLimit(`rsvp-submit:${clientIp(headers)}`, 60, 60_000);
  if (!ip.ok) return ip;
  return rateLimit(`rsvp-submit-token:${token}`, 10, 60_000);
}
