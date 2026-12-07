import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/api";
import { audit } from "@/lib/audit";
import { GuestFilterSchema, listGuests } from "@/lib/guests/service";
import { guestsToCsv, guestsToXlsx } from "@/lib/guests/export";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async (req) => {
  const params = Object.fromEntries([...req.nextUrl.searchParams].filter(([k, v]) => k !== "format" && v !== ""));
  const guests = await listGuests(GuestFilterSchema.parse(params));
  const format = req.nextUrl.searchParams.get("format") === "csv" ? "csv" : "xlsx";
  await audit("guests.exported", { actor: "admin", details: { format, count: guests.length } });
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === "csv") {
    return new NextResponse(guestsToCsv(guests), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="guests-${stamp}.csv"` },
    });
  }
  const buf = await guestsToXlsx(guests);
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="guests-${stamp}.xlsx"`,
    },
  });
});
