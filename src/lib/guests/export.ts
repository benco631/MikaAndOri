import ExcelJS from "exceljs";
import { DIET_LABEL, type DietChoice } from "../rsvp/questions";
import Papa from "papaparse";
import type { Guest } from "@/generated/prisma/client";
import { formatPhoneDisplay } from "../phone";
import { rsvpUrl } from "../rsvp/links";

export const RSVP_LABELS: Record<string, string> = {
  PENDING: "ממתין לתשובה",
  CONFIRMED: "מגיע/ה",
  DECLINED: "לא מגיע/ה",
  UNDECIDED: "לא בטוח/ה",
};
export const INVITE_LABELS: Record<string, string> = {
  NOT_SENT: "לא נשלחה",
  QUEUED: "בתור",
  SENT: "נשלחה",
  DELIVERED: "נמסרה",
  READ: "נקראה",
  FAILED: "נכשלה",
};
export const STD_LABELS: Record<string, string> = {
  PENDING: "",
  CONFIRMED: "משתדלים להגיע",
  DECLINED: "כנראה שלא",
  UNDECIDED: "לא יודעים",
};
export const CONSENT_LABELS: Record<string, string> = {
  UNKNOWN: "לא ידוע",
  GRANTED: "מאושר",
  OPTED_OUT: "ביקש/ה הסרה",
};

const COLUMNS: { header: string; value: (g: Guest) => string | number }[] = [
  { header: "שם מלא", value: (g) => g.fullName },
  { header: "טלפון", value: (g) => formatPhoneDisplay(g.phone) },
  { header: "קבוצה", value: (g) => g.group ?? "" },
  { header: "מקסימום מוזמנים", value: (g) => g.maxGuests ?? "" },
  { header: "סטטוס", value: (g) => RSVP_LABELS[g.rsvpStatus] },
  { header: "מבוגרים", value: (g) => g.adults ?? "" },
  { header: "ילדים", value: (g) => g.children ?? "" },
  { header: "סה״כ", value: (g) => g.totalAttendees ?? "" },
  { header: "הזמנה", value: (g) => INVITE_LABELS[g.inviteStatus] },
  { header: "תזכורות", value: (g) => g.reminderCount },
  { header: "תשובה אחרונה", value: (g) => g.lastResponseText ?? "" },
  { header: "הסכמה", value: (g) => CONSENT_LABELS[g.consentStatus] },
  { header: "הערות", value: (g) => g.notes ?? "" },
  { header: "דרישות אוכל", value: (g) => g.dietChoices.map((c) => DIET_LABEL[c as DietChoice] ?? c).join(", ") },
  { header: "מנות טבעוניות", value: (g) => (g.dietChoices.includes("vegan") ? (g.veganMeals ?? "") : "") },
  { header: "מנות צמחוניות", value: (g) => (g.dietChoices.includes("vegetarian") ? (g.vegetarianMeals ?? "") : "") },
  { header: "מנות ילדים", value: (g) => (g.dietChoices.includes("kids") ? (g.kidsMeals ?? "") : "") },
  { header: "אלרגיה למזון", value: (g) => (g.dietChoices.includes("allergy") ? "כן" : "") },
  { header: "פירוט אלרגיה", value: (g) => (g.dietChoices.includes("allergy") ? (g.allergyDetails ?? "") : "") },
  { header: "צריכים הסעה", value: (g) => (g.needsTransport === true ? "כן" : g.needsTransport === false ? "לא" : "") },
  { header: "נקודת איסוף", value: (g) => (g.needsTransport ? (g.transportPickup ?? "") : "") },
  { header: "הערת תזונה (ישנה)", value: (g) => g.dietary ?? "" },
  { header: "הערות האורח/ת", value: (g) => g.guestMessage ?? "" },
  { header: "עדכון אחרון באתר", value: (g) => (g.rsvpLastSubmittedAt ? formatDateTime(g.rsvpLastSubmittedAt) : "") },
  { header: "שמרו את התאריך", value: (g) => STD_LABELS[g.stdStatus] },
  { header: "קישור אישי", value: (g) => (g.rsvpToken ? rsvpUrl(g.rsvpToken) : "בוטל") },
];

function formatDateTime(d: Date): string {
  return d.toLocaleString("he-IL", { timeZone: process.env.APP_TIMEZONE || "Asia/Jerusalem", day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** Neutralise spreadsheet formula injection (=, +, -, @ at cell start). */
function safeCell(v: string | number): string | number {
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(v)) return "'" + v;
  return v;
}

export function guestsToCsv(guests: Guest[]): string {
  const data = guests.map((g) => COLUMNS.map((c) => safeCell(c.value(g))));
  // BOM so Excel opens Hebrew UTF-8 correctly
  return "﻿" + Papa.unparse({ fields: COLUMNS.map((c) => c.header), data });
}

export async function guestsToXlsx(guests: Guest[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("אורחים", { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
  ws.columns = COLUMNS.map((c) => ({ header: c.header, width: Math.max(12, c.header.length + 4) }));
  ws.getRow(1).font = { bold: true };
  for (const g of guests) ws.addRow(COLUMNS.map((c) => safeCell(c.value(g))));
  const confirmed = guests.filter((g) => g.rsvpStatus === "CONFIRMED");
  ws.addRow([]);
  // Totals of the confirmed guests under their own columns: people and special meals.
  const totals = COLUMNS.map((c, i) => (i === 0 ? "סה״כ מאושרים" : TOTALLED.has(c.header) ? confirmed.reduce((a, g) => a + (Number(c.value(g)) || 0), 0) : ""));
  ws.addRow(totals).font = { bold: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const TOTALLED = new Set(["מבוגרים", "ילדים", "סה״כ", "מנות טבעוניות", "מנות צמחוניות", "מנות ילדים"]);
