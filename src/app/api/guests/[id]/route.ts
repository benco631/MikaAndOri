import { NextResponse } from "next/server";
import { adminRoute, HttpError, readJson } from "@/lib/api";
import { prisma } from "@/lib/db";
import { deleteGuest, exportGuestData, updateGuest } from "@/lib/guests/service";

export const dynamic = "force-dynamic";

export const GET = adminRoute<{ id: string }>(async (req, { id }) => {
  if (req.nextUrl.searchParams.get("export") === "1") {
    const data = await exportGuestData(id);
    return new NextResponse(JSON.stringify(data, null, 2), {
      headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="guest-${id}.json"` },
    });
  }
  const guest = await prisma.guest.findUnique({ where: { id } });
  if (!guest) throw new HttpError(404, "אורח/ת לא נמצא/ה");
  return NextResponse.json({ guest });
});

export const PATCH = adminRoute<{ id: string }>(async (req, { id }) => {
  const guest = await updateGuest(id, await readJson(req));
  return NextResponse.json({ guest });
});

export const DELETE = adminRoute<{ id: string }>(async (_req, { id }) => {
  await deleteGuest(id);
  return NextResponse.json({ ok: true });
});
