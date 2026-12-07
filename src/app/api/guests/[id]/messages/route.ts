import { NextResponse } from "next/server";
import { adminRoute, readJson } from "@/lib/api";
import { prisma } from "@/lib/db";
import { sendManualMessage } from "@/lib/guests/service";

export const dynamic = "force-dynamic";

export const GET = adminRoute<{ id: string }>(async (_req, { id }) => {
  const [messages, guest, responses] = await Promise.all([
    prisma.message.findMany({ where: { guestId: id }, orderBy: { createdAt: "asc" }, take: 500 }),
    prisma.guest.findUnique({ where: { id } }),
    prisma.rsvpResponse.findMany({ where: { guestId: id }, orderBy: { createdAt: "desc" }, take: 100 }),
  ]);
  return NextResponse.json({ messages, guest, responses });
});

export const POST = adminRoute<{ id: string }>(async (req, { id }) => {
  const res = await sendManualMessage(id, await readJson(req));
  return NextResponse.json(res, { status: 201 });
});
