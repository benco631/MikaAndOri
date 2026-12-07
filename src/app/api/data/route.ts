/** Privacy tools: export everything as JSON, or permanently delete all guest data. */
import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute, HttpError, readJson } from "@/lib/api";
import { deleteAllGuestData, exportAllData } from "@/lib/guests/service";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async () => {
  const data = await exportAllData();
  return new NextResponse(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="wedding-rsvp-export-${new Date().toISOString().slice(0, 10)}.json"`,
    },
  });
}, { limit: 10 });

export const DELETE = adminRoute(async (req) => {
  const { confirm } = z.object({ confirm: z.string() }).parse(await readJson(req));
  if (confirm !== "מחק הכל") throw new HttpError(400, 'לאישור יש להקליד "מחק הכל"');
  const res = await deleteAllGuestData();
  return NextResponse.json(res);
}, { limit: 5 });
