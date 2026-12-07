import { NextResponse } from "next/server";
import { adminRoute, HttpError } from "@/lib/api";
import { importGuests, ImportOptionsSchema, parseCsv, parsePastedList, parseXlsx, type RawGuestRow } from "@/lib/guests/import";

export const dynamic = "force-dynamic";
const MAX_FILE = 5 * 1024 * 1024;

export const POST = adminRoute(async (req) => {
  const form = await req.formData();
  const options = ImportOptionsSchema.parse({
    consentForAll: form.get("consentForAll") === "true",
    defaultGroup: (form.get("defaultGroup") as string) || undefined,
    onDuplicate: (form.get("onDuplicate") as string) || "skip",
  });

  let rows: RawGuestRow[];
  const file = form.get("file");
  const pasted = form.get("text");
  if (file && typeof file !== "string") {
    if (file.size > MAX_FILE) throw new HttpError(413, "הקובץ גדול מדי (עד 5MB)");
    const name = file.name.toLowerCase();
    if (name.endsWith(".xlsx")) rows = await parseXlsx(await file.arrayBuffer());
    else if (name.endsWith(".csv") || name.endsWith(".txt")) rows = parseCsv(await file.text());
    else throw new HttpError(400, "סוג קובץ לא נתמך – CSV או XLSX בלבד");
  } else if (typeof pasted === "string" && pasted.trim()) {
    if (pasted.length > 500_000) throw new HttpError(413, "הטקסט ארוך מדי");
    rows = parsePastedList(pasted);
  } else {
    throw new HttpError(400, "לא נבחר קובץ ולא הודבקה רשימה");
  }
  if (rows.length > 5000) throw new HttpError(400, "עד 5000 שורות בייבוא אחד");

  const report = await importGuests(rows, options);
  return NextResponse.json({ report, rows: rows.length });
});
