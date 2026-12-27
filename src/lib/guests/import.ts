import { MAX_PARTY } from "../rsvp/questions";
import Papa from "papaparse";
import ExcelJS from "exceljs";
import { z } from "zod";
import { prisma } from "../db";
import { normalizePhone } from "../phone";
import { audit } from "../audit";

export type RawGuestRow = {
  fullName?: string;
  phone?: string;
  group?: string;
  maxGuests?: string | number;
  notes?: string;
  consent?: string;
};

const HEADER_ALIASES: Record<keyof RawGuestRow, string[]> = {
  fullName: ["name", "full name", "fullname", "שם", "שם מלא", "שם האורח", "אורח"],
  phone: ["phone", "phone number", "mobile", "טלפון", "נייד", "מספר", "מספר טלפון", "פלאפון", "סלולרי"],
  group: ["group", "קבוצה", "שיוך", "צד", "קטגוריה"],
  maxGuests: ["max", "max guests", "maxguests", "invited", "מקסימום", "מקסימום מוזמנים", "מספר מוזמנים", "מוזמנים", "כמות"],
  notes: ["notes", "note", "הערות", "הערה"],
  consent: ["consent", "opt in", "optin", "הסכמה", "אישור קבלת הודעות"],
};

function normHeader(h: string): string {
  return h.replace(/[‎‏﻿]/g, "").trim().toLowerCase().replace(/[_\-]+/g, " ");
}

export function mapHeader(header: string): keyof RawGuestRow | null {
  const h = normHeader(header);
  for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.includes(h)) return key as keyof RawGuestRow;
  }
  return null;
}

function rowsFromMatrix(matrix: string[][]): RawGuestRow[] {
  if (matrix.length === 0) return [];
  const header = matrix[0].map((h) => mapHeader(String(h ?? "")));
  const hasHeader = header.includes("phone");
  const body = hasHeader ? matrix.slice(1) : matrix;
  // Without a header row assume: name, phone, group, maxGuests, notes
  const columns: (keyof RawGuestRow | null)[] = hasHeader ? header : ["fullName", "phone", "group", "maxGuests", "notes"];
  return body
    .filter((r) => r.some((c) => String(c ?? "").trim() !== ""))
    .map((r) => {
      const row: RawGuestRow = {};
      columns.forEach((key, i) => {
        if (key && r[i] !== undefined && r[i] !== null) row[key] = String(r[i]).trim() as never;
      });
      return row;
    });
}

export function parseCsv(text: string): RawGuestRow[] {
  const res = Papa.parse<string[]>(text.replace(/^﻿/, ""), { skipEmptyLines: true });
  return rowsFromMatrix(res.data);
}

export async function parseXlsx(buffer: ArrayBuffer | Buffer): Promise<RawGuestRow[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const matrix: string[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const values: string[] = [];
    for (let c = 1; c <= Math.max(ws.columnCount, 1); c++) {
      const v = row.getCell(c).value;
      if (v === null || v === undefined) values.push("");
      else if (typeof v === "object" && "text" in v) values.push(String((v as { text: unknown }).text));
      else if (typeof v === "object" && "result" in v) values.push(String((v as { result: unknown }).result ?? ""));
      else values.push(String(v));
    }
    matrix.push(values);
  });
  return rowsFromMatrix(matrix);
}

/**
 * Parse a pasted list. Each line may be "phone", "name phone", "name, phone"
 * or "phone name". Tabs (pasted from spreadsheets) are treated as separators.
 */
export function parsePastedList(text: string): RawGuestRow[] {
  const rows: RawGuestRow[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/[‎‏]/g, "").trim();
    if (!line) continue;
    const m = /(\+?\d[\d\s\-().]{6,}\d)/.exec(line);
    if (!m) {
      rows.push({ fullName: line, phone: "" });
      continue;
    }
    const phone = m[1];
    const name = (line.slice(0, m.index) + " " + line.slice(m.index + phone.length))
      .replace(/[,;\t|]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    rows.push({ fullName: name, phone });
  }
  return rows;
}

const YES = /^(yes|y|true|1|כן|v|✓|✔|מאושר|granted)$/i;

export const ImportOptionsSchema = z.object({
  /** Admin confirms all guests in this batch agreed to receive WhatsApp messages. */
  consentForAll: z.boolean().default(false),
  defaultGroup: z.string().trim().max(50).optional(),
  onDuplicate: z.enum(["skip", "update"]).default("skip"),
});
export type ImportOptions = z.infer<typeof ImportOptionsSchema>;

export type ImportReport = {
  created: number;
  updated: number;
  duplicates: number;
  errors: { row: number; error: string }[];
};

export async function importGuests(rows: RawGuestRow[], options: Partial<ImportOptions> = {}): Promise<ImportReport> {
  const opts = ImportOptionsSchema.parse(options);
  const report: ImportReport = { created: 0, updated: 0, duplicates: 0, errors: [] };
  const seen = new Set<string>();

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const rowNo = i + 1;
    const phone = normalizePhone(r.phone);
    if (!phone.ok) {
      report.errors.push({ row: rowNo, error: phone.error });
      continue;
    }
    if (seen.has(phone.e164)) {
      report.duplicates++;
      continue;
    }
    seen.add(phone.e164);

    const fullName = (r.fullName ?? "").trim().slice(0, 120) || "אורח/ת";
    let maxGuests: number | null = null;
    if (r.maxGuests !== undefined && String(r.maxGuests).trim() !== "") {
      const n = Number(String(r.maxGuests).trim());
      if (!Number.isInteger(n) || n < 1 || n > MAX_PARTY) {
        report.errors.push({ row: rowNo, error: `מספר מוזמנים לא תקין (1–${MAX_PARTY})` });
        continue;
      }
      maxGuests = n;
    }
    const group = (r.group?.trim() || opts.defaultGroup || "").slice(0, 50) || null;
    const consent = opts.consentForAll || (r.consent !== undefined && YES.test(r.consent.trim()));

    const existing = await prisma.guest.findUnique({ where: { phone: phone.e164 } });
    if (existing) {
      if (opts.onDuplicate === "skip") {
        report.duplicates++;
        continue;
      }
      await prisma.guest.update({
        where: { id: existing.id },
        data: {
          fullName,
          group,
          maxGuests,
          notes: r.notes?.slice(0, 1000) || existing.notes,
          ...(consent && existing.consentStatus === "UNKNOWN"
            ? { consentStatus: "GRANTED", consentSource: "import", consentAt: new Date() }
            : {}),
        },
      });
      report.updated++;
      continue;
    }
    await prisma.guest.create({
      data: {
        fullName,
        phone: phone.e164,
        group,
        maxGuests,
        notes: r.notes?.slice(0, 1000) || null,
        ...(consent ? { consentStatus: "GRANTED", consentSource: "import", consentAt: new Date() } : {}),
      },
    });
    report.created++;
  }

  await audit("guests.import", {
    actor: "admin",
    details: { created: report.created, updated: report.updated, duplicates: report.duplicates, errors: report.errors.length },
  });
  return report;
}
