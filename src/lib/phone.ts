import { parsePhoneNumberFromString } from "libphonenumber-js/max";

export type PhoneResult = { ok: true; e164: string } | { ok: false; error: string };

/**
 * Normalize a phone number to E.164. Numbers without a country code are
 * treated as Israeli (050-1234567 → +972501234567).
 */
export function normalizePhone(raw: string | number | null | undefined): PhoneResult {
  if (raw === null || raw === undefined) return { ok: false, error: "חסר מספר טלפון" };
  let input = String(raw).trim();
  if (!input) return { ok: false, error: "חסר מספר טלפון" };

  // Strip invisible direction marks often pasted from Hebrew text, and common separators.
  input = input.replace(/[‎‏‪-‮]/g, "").replace(/[\s().\-–]/g, "");
  if (input.startsWith("00")) input = "+" + input.slice(2);
  // Excel often drops the leading zero of Israeli mobiles: 501234567
  if (/^5\d{8}$/.test(input)) input = "0" + input;
  // 972XXXXXXXXX without plus
  if (/^972\d{8,9}$/.test(input)) input = "+" + input;
  // +9720501234567 (leading zero kept after the country code)
  input = input.replace(/^\+9720/, "+972");

  if (!/^\+?\d{7,15}$/.test(input)) return { ok: false, error: "מספר טלפון לא תקין" };

  const parsed = parsePhoneNumberFromString(input, "IL");
  if (!parsed || !parsed.isValid()) return { ok: false, error: "מספר טלפון לא תקין" };
  return { ok: true, e164: parsed.number };
}

/** WhatsApp Cloud API expects the number without "+". */
export function toWhatsAppId(e164: string): string {
  return e164.replace(/^\+/, "");
}

/** WhatsApp webhooks send numbers without "+". */
export function fromWhatsAppId(waId: string): string {
  const r = normalizePhone(waId.startsWith("+") ? waId : "+" + waId);
  return r.ok ? r.e164 : "+" + waId.replace(/\D/g, "");
}

/** Display format for the dashboard, e.g. 050-123-4567 for Israeli mobiles. */
export function formatPhoneDisplay(e164: string): string {
  const m = /^\+972(5\d)(\d{3})(\d{4})$/.exec(e164);
  if (m) return `0${m[1]}-${m[2]}-${m[3]}`;
  return e164;
}

/** Mask for logs/audit: +97250****567 */
export function maskPhone(e164: string): string {
  if (e164.length < 8) return "***";
  return e164.slice(0, 6) + "****" + e164.slice(-3);
}
