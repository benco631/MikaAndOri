/**
 * Wedding-local time helpers (the wedding's timezone is APP_TIMEZONE, Asia/Jerusalem by default),
 * calendar files and navigation links. Pure functions – no database access.
 */
import type { Settings } from "../settings";
import { coupleNames } from "../settings";
import { stripEmoji } from "./text";

export function appTimezone(): string {
  return process.env.APP_TIMEZONE || "Asia/Jerusalem";
}

function parseYmd(ymd: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? [+m[1], +m[2], +m[3]] : null;
}

/** Offset (ms) of `tz` from UTC at the given instant. */
function tzOffsetMs(at: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** "2027-06-10" + "19:30" in the wedding timezone → UTC instant (DST-aware). */
export function zonedToUtc(ymd: string, hm: string, tz = appTimezone()): Date | null {
  const d = parseYmd(ymd);
  if (!d) return null;
  const t = /^(\d{2}):(\d{2})$/.exec(hm) ?? ["", "00", "00"];
  const guess = Date.UTC(d[0], d[1] - 1, d[2], +t[1], +t[2]);
  let utc = guess - tzOffsetMs(new Date(guess), tz);
  utc = guess - tzOffsetMs(new Date(utc), tz); // second pass settles DST transitions
  return new Date(utc);
}

/** RSVP changes are accepted until the end of the deadline day (wedding timezone). No deadline = open. */
export function rsvpDeadlinePassed(deadline: string, now = new Date()): boolean {
  const end = zonedToUtc(deadline, "23:59");
  return !!end && now.getTime() > end.getTime() + 59_999;
}

/** True once the wedding day is over (wedding timezone). Unknown date = false. */
export function weddingIsOver(weddingDate: string, now = new Date()): boolean {
  const end = zonedToUtc(weddingDate, "23:59");
  return !!end && now.getTime() > end.getTime() + 59_999;
}

/** Start instant of the wedding (date + time, or the date at 00:00 when no time is set). */
export function weddingStart(s: Pick<Settings, "weddingDate" | "weddingTime">): Date | null {
  return zonedToUtc(s.weddingDate, s.weddingTime || "00:00");
}

const EVENT_HOURS = 5;

function icsDate(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function icsEscape(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** RFC 5545 line folding: max 75 octets per line, continuation lines start with a space. */
function fold(line: string): string {
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch, "utf8");
    if (bytes + b > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join("\r\n ");
}

export function eventTitle(s: Pick<Settings, "brideName" | "groomName">): string {
  return stripEmoji(`החתונה של ${coupleNames(s)}`);
}

export function venueText(s: Pick<Settings, "venueName" | "venueAddress">): string {
  return stripEmoji([s.venueName, s.venueAddress].filter(Boolean).join(", "));
}

/** An .ics calendar file for the wedding (null when the date is not set). */
export function buildIcs(s: Settings, uidSeed: string, now = new Date()): string | null {
  const day = parseYmd(s.weddingDate);
  if (!day) return null;
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Wedding RSVP//HE", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "BEGIN:VEVENT"];
  lines.push(`UID:wedding-${uidSeed}@wedding-rsvp`, `DTSTAMP:${icsDate(now)}`);
  if (s.weddingTime) {
    const start = weddingStart(s)!;
    lines.push(`DTSTART:${icsDate(start)}`, `DTEND:${icsDate(new Date(start.getTime() + EVENT_HOURS * 3_600_000))}`);
  } else {
    const next = new Date(Date.UTC(day[0], day[1] - 1, day[2] + 1));
    lines.push(`DTSTART;VALUE=DATE:${s.weddingDate.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${next.toISOString().slice(0, 10).replace(/-/g, "")}`);
  }
  lines.push(`SUMMARY:${icsEscape(eventTitle(s))}`);
  if (venueText(s)) lines.push(`LOCATION:${icsEscape(venueText(s))}`);
  lines.push("END:VEVENT", "END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

/** "Add to Google Calendar" link (null when the date is not set). */
export function googleCalendarUrl(s: Settings): string | null {
  const day = parseYmd(s.weddingDate);
  if (!day) return null;
  let dates: string;
  if (s.weddingTime) {
    const start = weddingStart(s)!;
    dates = `${icsDate(start)}/${icsDate(new Date(start.getTime() + EVENT_HOURS * 3_600_000))}`;
  } else {
    const next = new Date(Date.UTC(day[0], day[1] - 1, day[2] + 1)).toISOString().slice(0, 10).replace(/-/g, "");
    dates = `${s.weddingDate.replace(/-/g, "")}/${next}`;
  }
  const p = new URLSearchParams({ action: "TEMPLATE", text: eventTitle(s), dates, ctz: appTimezone() });
  if (venueText(s)) p.set("location", venueText(s));
  return `https://calendar.google.com/calendar/render?${p.toString()}`;
}

/** Waze / Google Maps links: explicit setting → legacy maps link of the right kind → search by address. */
export function navigationLinks(s: Settings): { waze: string | null; google: string | null } {
  const q = venueText(s);
  const legacy = s.mapsLink || "";
  const waze = s.wazeLink || (/waze\.com/i.test(legacy) ? legacy : q ? `https://waze.com/ul?q=${encodeURIComponent(q)}&navigate=yes` : null);
  const google =
    s.googleMapsLink ||
    (/google\.[^/]+\/maps|goo\.gl\/maps|maps\.app\.goo\.gl/i.test(legacy) ? legacy : q ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}` : null);
  return { waze, google };
}
