/**
 * Countdown to the wedding. Pure – shared by the browser and tests.
 *
 * The target instant is computed on the server from the wedding date + time in the wedding
 * timezone (Asia/Jerusalem by default, DST-aware – see zonedToUtc), and sent as an ISO UTC string.
 * The browser only subtracts its own clock from that instant, so the result is the same in any
 * device timezone, and a page refresh simply recomputes it.
 */
export type CountdownParts = { days: number; hours: number; minutes: number; seconds: number; started: boolean };

export function countdownParts(targetMs: number, nowMs: number): CountdownParts {
  if (!Number.isFinite(targetMs) || !Number.isFinite(nowMs)) return { days: 0, hours: 0, minutes: 0, seconds: 0, started: false };
  const diff = targetMs - nowMs;
  if (diff <= 0) return { days: 0, hours: 0, minutes: 0, seconds: 0, started: true }; // never negative
  // Whole seconds remaining, rounded up: 00:00:00 is shown exactly when the wedding starts.
  const total = Math.ceil(diff / 1000);
  return {
    days: Math.floor(total / 86_400),
    hours: Math.floor((total % 86_400) / 3_600),
    minutes: Math.floor((total % 3_600) / 60),
    seconds: total % 60,
    started: false,
  };
}

/** Milliseconds until the next whole-second boundary of the remaining time (keeps ticks in step). */
export function msToNextTick(targetMs: number, nowMs: number): number {
  const rem = (targetMs - nowMs) % 1000;
  const ms = rem > 0 ? rem : 1000 + rem;
  return Math.min(1000, Math.max(20, ms + 5));
}
